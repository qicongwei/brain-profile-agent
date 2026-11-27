/* 验证「WebGPU能力检测.html」本身能正常跑完（headless 下 GPU 为 null，走降级路径） */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PAGE = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/WebGPU%E8%83%BD%E5%8A%9B%E6%A3%80%E6%B5%8B.html";
const PORT = 9344;
const USERDIR = path.join(os.tmpdir(), "cdpw_" + Date.now());

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString("base64");
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      headers: { Connection: "Upgrade", Upgrade: "websocket",
        "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" }
    });
    req.on("upgrade", (res, socket) => {
      const sock = socket; let buf = Buffer.alloc(0); const hs = [];
      sock.on("data", d => {
        buf = Buffer.concat([buf, d]);
        while (true) {
          if (buf.length < 2) break;
          let len = buf[1] & 0x7f, off = 2;
          if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
          else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          if (buf.length < off + len) break;
          const payload = buf.slice(off, off + len).toString("utf8");
          buf = buf.slice(off + len);
          hs.forEach(h => h(payload));
        }
      });
      resolve({
        send(obj) {
          const data = Buffer.from(JSON.stringify(obj), "utf8");
          const len = data.length; let header;
          if (len < 126) header = Buffer.from([0x81, 0x80 | len]);
          else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
          else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
          const mask = crypto.randomBytes(4);
          const m = Buffer.alloc(len);
          for (let i = 0; i < len; i++) m[i] = data[i] ^ mask[i % 4];
          sock.write(Buffer.concat([header, mask, m]));
        },
        onMessage(h) { hs.push(h); },
        close() { sock.destroy(); }
      });
    });
    req.on("error", reject); req.end();
  });
}
const getJSON = p => new Promise((res, rej) => {
  http.get({ host: "127.0.0.1", port: PORT, path: p }, r => {
    let s = ""; r.on("data", d => s += d); r.on("end", () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
  }).on("error", rej);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const chrome = spawn(CHROME, ["--headless=new", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT, "--user-data-dir=" + USERDIR, "--window-size=1000,1400", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  const errors = [];
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
    if (m.method === "Runtime.exceptionThrown")
      errors.push("pageerror: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      errors.push("console: " + m.params.args.map(a => a.value || a.description || "").join(" "));
  });
  const call = (m, p) => new Promise(r => { const id = ++msgId; pending[id] = r; ws.send({ id, method: m, params: p || {} }); });
  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: PAGE });
  await sleep(1200);

  const ev = async e => {
    const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || "").slice(0, 100) };
    return r ? r.result.value : null;
  };

  console.log("页面标题:", await ev(`document.title`));
  console.log("按钮存在:", await ev(`!!document.getElementById("runBtn")`));

  await ev(`document.getElementById("runBtn").click()`);
  await sleep(9000);

  const out = await ev(`(() => {
    const v = document.getElementById("verdict");
    return {
      verdictShown: v.classList.contains("show"),
      verdictClass: v.className,
      verdictText: v.textContent.replace(/\\s+/g, " ").trim().slice(0, 60),
      cardsShown: ["c0","c1","c2","c3"].filter(id => document.getElementById(id).style.display === "block").length,
      envRows: document.querySelectorAll("#tbl0 tr").length,
      gpuRows: document.querySelectorAll("#tbl1 tr").length,
      netRows: document.querySelectorAll("#tbl3 tr").length,
      netCells: [...document.querySelectorAll("#tbl3 tr td:last-child")].map(t => t.textContent.trim().slice(0, 22)),
      hasRaw: document.getElementById("raw").textContent.length > 100,
      copyVisible: document.getElementById("copyBtn").style.display !== "none",
      btnBack: document.getElementById("runBtn").textContent
    };
  })()`);

  console.log("\n=== 运行结果 ===");
  console.log(JSON.stringify(out, null, 1));
  console.log("\n运行时错误:", errors.length ? errors : "无");

  const ok = errors.length === 0
    && out.verdictShown && out.cardsShown === 4
    && out.envRows === 6 && out.gpuRows >= 2 && out.netRows === 5
    && out.hasRaw && out.copyVisible
    && /WebGPU 可用/.test(out.verdictText);

  console.log("\n>>> " + (ok ? "验证页自身运行正常（降级路径符合预期）" : "存在问题"));
  ws.close(); chrome.kill();
})();
