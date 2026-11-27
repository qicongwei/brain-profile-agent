/* 探针：本机 Chromium 是否可用 Chrome 内置 AI（Gemini Nano / Prompt API） */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const os = require("os");
const path = require("path");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const HTML = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html";
const PORT = 9341;
const USERDIR = path.join(os.tmpdir(), "cdp_ai_" + Date.now());

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString("base64");
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" }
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT, "--user-data-dir=" + USERDIR, "--window-size=1280,900", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }
  console.log("Chromium:", ver["Browser"]);
  console.log("UA:", ver["User-Agent"]);

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
  });
  const call = (method, params) => new Promise(res => { const id = ++msgId; pending[id] = res; ws.send({ id, method, params: params || {} }); });
  const ev = async expr => {
    const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || r.exceptionDetails.text) };
    return r ? r.result.value : null;
  };

  await call("Runtime.enable");
  await call("Page.navigate", { url: HTML });
  await sleep(2000);

  const probe = await ev(`(async () => {
    const out = {};
    out.secureContext = window.isSecureContext;
    out.origin = location.origin;
    out.hasLanguageModel = typeof LanguageModel !== "undefined";
    out.hasAI = typeof window.ai !== "undefined";
    out.hasSummarizer = typeof Summarizer !== "undefined";
    if (out.hasLanguageModel) {
      try { out.availability = await LanguageModel.availability(); }
      catch (e) { out.availability = "ERR: " + e.message; }
    }
    try {
      out.storage = await navigator.storage.estimate();
    } catch (e) { out.storage = "ERR"; }
    out.deviceMemory = navigator.deviceMemory || "unknown";
    out.hardwareConcurrency = navigator.hardwareConcurrency || "unknown";
    return out;
  })()`);

  console.log("\n=== Chrome 内置 AI 探测结果 ===");
  console.log(JSON.stringify(probe, null, 2));

  const fetchProbe = await ev(`(async () => {
    const out = {};
    try {
      const r = await fetch("./scripts/cohort.json");
      out.fetchOk = true; out.status = r.status;
    } catch (e) { out.fetchOk = false; out.fetchErr = String(e.message).slice(0, 120); }
    try {
      const x = new XMLHttpRequest();
      x.open("GET", "./scripts/cohort.json", false);
      x.send();
      out.xhrOk = x.status === 200 || x.status === 0;
    } catch (e) { out.xhrOk = false; out.xhrErr = String(e.message).slice(0, 120); }
    out.workerTest = typeof Worker !== "undefined";
    return out;
  })()`);

  console.log("\n=== file:// 能否读取同目录文件（决定模型文件能否外挂） ===");
  console.log(JSON.stringify(fetchProbe, null, 2));

  ws.close(); chrome.kill();
})();
