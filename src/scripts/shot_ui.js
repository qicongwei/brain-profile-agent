/* 拍三张图：首次打开的空数据态 / 工程细节菜单展开 / 选中档案后的填充态 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");
const fs = require("fs");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PAGE = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html";
const OUT = "C:\\Users\\i\\WorkBuddy\\2026-10-29-13-52-34\\shots";
const PORT = 9381;
const USERDIR = path.join(os.tmpdir(), "cdpu_" + Date.now());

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
    "--remote-debugging-port=" + PORT, "--user-data-dir=" + USERDIR, "--window-size=1400,900", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
  });
  const call = (m, p) => new Promise(r => { const id = ++msgId; pending[id] = r; ws.send({ id, method: m, params: p || {} }); });
  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: PAGE });
  await sleep(1800);

  const ev = async e => {
    const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true });
    return r && !r.exceptionDetails ? r.result.value : null;
  };
  const shot = async name => {
    const r = await call("Page.captureScreenshot", { format: "png" });
    if (r && r.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, "base64"));
    console.log("  已截图", name);
  };

  // 1. 首次打开：空数据态
  console.log("=== 首屏（无数据）===");
  console.log(await ev(`(() => {
    const nb = document.getElementById("nativeBox");
    const mt = document.getElementById("metrics");
    return { metricsText: mt.textContent.replace(/\\s+/g," ").trim().slice(0, 60),
             nativeText: nb.textContent.replace(/\\s+/g," ").trim().slice(0, 50) };
  })()`));
  await shot("u1_empty.png");

  // 2. 工程细节菜单展开
  await ev(`document.getElementById("moreBtn").click(); "ok"`);
  await sleep(350);
  console.log("菜单可见:", await ev(`!document.getElementById("moreMenu").classList.contains("hide")`));
  await shot("u2_moremenu.png");
  await ev(`document.getElementById("moreBtn").click(); "ok"`);

  // 3. 选中档案后
  await ev(`(() => { const s=document.getElementById("subjSel"); s.value="0"; s.dispatchEvent(new Event("change")); return "ok"; })()`);
  await sleep(500);
  console.log("=== 选中后 ===");
  console.log(await ev(`(() => {
    const mt = document.getElementById("metrics");
    return { metricsText: mt.textContent.replace(/\\s+/g," ").trim().slice(0, 60),
             tiles: document.querySelectorAll("#nativeBox .nattile").length };
  })()`));
  await shot("u3_selected.png");

  // 4. 数据管理：两条路径
  await ev(`switchView("import"); "ok"`);
  await sleep(600);
  console.log("=== 数据管理（默认 路径1）===");
  console.log(await ev(`(() => ({
    cards: document.querySelectorAll(".pathcard").length,
    noneVisible: !document.getElementById("pathNone").classList.contains("hide"),
    eegVisible: !document.getElementById("pathEeg").classList.contains("hide"),
    folds: document.querySelectorAll(".advfold").length
  }))()`));
  await shot("u4_data_none.png");

  await ev(`(() => { document.querySelector('.pathcard[data-p="eeg"]').click(); return "ok"; })()`);
  await sleep(400);
  console.log("=== 切到 路径2 ===");
  console.log(await ev(`(() => ({
    eegVisible: !document.getElementById("pathEeg").classList.contains("hide"),
    hasDrop: !!document.getElementById("upZone"),
    hasJudge: !!document.getElementById("impJudge")
  }))()`));
  await shot("u5_data_eeg.png");

  ws.close(); chrome.kill();
})();
