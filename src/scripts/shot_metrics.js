/**
 * 拍两张「科学依据」相关截图：
 *   1. 右侧指标卡（每个指标标了公式）
 *   2. 知识库「指标是怎么算出来的」这篇
 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9361;
const USERDIR = path.join(os.tmpdir(), "cdp_shot_" + Date.now());
const BASE = process.env.BB_BASE || "http://127.0.0.1:8765";
const OUT = path.join(__dirname, "..", "shots");
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

(async () => {
  const chrome = spawn(CHROME, [
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT, "--user-data-dir=" + USERDIR,
    "--window-size=1520,1000", "--window-position=20,20", "about:blank"
  ], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 80; i++) { try { ver = await getJSON("/json/version"); break; } catch { await sleep(250); } }
  if (!ver) { console.error("Chrome 启动失败"); chrome.kill(); process.exit(1); }

  const page = (await getJSON("/json/list")).find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m.result); }
  });
  const cmd = (method, params = {}) => new Promise(r => {
    const mid = ++id; pending.set(mid, r); ws.send({ id: mid, method, params });
  });
  await cmd("Runtime.enable"); await cmd("Page.enable");
  const ev = async e => {
    const r = await cmd("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true });
    return r && r.result ? r.result.value : null;
  };
  const shot = async name => {
    const r = await cmd("Page.captureScreenshot", { format: "png" });
    if (r && r.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, "base64")); console.log("  已保存", name); }
  };

  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(2500);
  await ev(`(async () => {
    const accs = await __authTest.accounts();
    if (!accs.some(a => a.username === "tester")) await __authTest.register("tester", "test-pass-123");
    const l = await __authTest.login("tester", "test-pass-123");
    await __authTest.boot({ migrated: false });
    return l.ok;
  })()`);
  await sleep(1500);

  // 选一个专注高的档案（SUBJ-05），指标卡更有看头
  await ev(`(() => { const s = document.getElementById("subjSel");
    const i = Array.from(s.options).findIndex(o => o.textContent.indexOf("SUBJ-05") >= 0);
    s.value = String(i >= 0 ? i : 1); s.dispatchEvent(new Event("change")); return "ok"; })()`);
  await sleep(900);
  await shot("m1_metric_cards.png");

  // 知识库那篇
  await ev(`(() => { switchView("kb"); return "ok"; })()`);
  await sleep(700);
  await ev(`(() => { if (typeof window.showDoc === "function") window.showDoc("metrics"); return "ok"; })()`);
  await sleep(700);
  await shot("m2_kb_metrics.png");

  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error("失败:", e.message); process.exit(1); });
