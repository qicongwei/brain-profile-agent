/* 探针：file:// 页面下能否用 WebGPU，能否联网拉模型资源 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const HTML = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html";
const PORT = 9343;
const USERDIR = path.join(os.tmpdir(), "cdpg_" + Date.now());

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
  const chrome = spawn(CHROME, ["--headless=new", "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=swiftshader", "--no-first-run",
    "--no-default-browser-check", "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR, "--window-size=1400,900", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }
  console.log("Chromium:", ver["Browser"]);

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
  });
  const call = (method, params) => new Promise(res => { const id = ++msgId; pending[id] = res; ws.send({ id, method, params: params || {} }); });
  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: HTML });
  await sleep(1500);

  const ev = async (expr, awaitP) => {
    const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: !!awaitP });
    if (r && r.exceptionDetails) return { err: (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 120) };
    return r ? r.result.value : null;
  };

  console.log("\n=== 1. 环境 ===");
  console.log(JSON.stringify(await ev(`({
    origin: location.origin,
    protocol: location.protocol,
    isSecureContext: window.isSecureContext,
    hasWebGPU: !!navigator.gpu,
    hasStorageEstimate: !!(navigator.storage && navigator.storage.estimate),
    hasCacheAPI: typeof caches !== "undefined"
  })`), null, 1));

  console.log("\n=== 2. WebGPU 适配器 ===");
  console.log(JSON.stringify(await ev(`(async () => {
    if (!navigator.gpu) return { ok: false, why: "navigator.gpu 不存在" };
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) return { ok: false, why: "requestAdapter 返回 null（无可用 GPU 或 headless 限制）" };
      const info = a.info || {};
      return { ok: true, vendor: info.vendor || "?", architecture: info.architecture || "?", maxBuffer: a.limits ? a.limits.maxBufferSize : null };
    } catch (e) { return { ok: false, why: e.message }; }
  })()`, true), null, 1));

  console.log("\n=== 3. file:// 下能否联网（关键）===");
  console.log(JSON.stringify(await ev(`(async () => {
    const out = {};
    const test = async (name, url) => {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 8000);
        const r = await fetch(url, { signal: ctl.signal });
        clearTimeout(t);
        out[name] = { ok: r.ok, status: r.status, type: r.type };
      } catch (e) { out[name] = { ok: false, err: e.message.slice(0, 80) }; }
    };
    await test("huggingface", "https://huggingface.co/api/models/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC");
    await test("jsdelivr", "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm/package.json");
    await test("unpkg", "https://unpkg.com/@mlc-ai/web-llm/package.json");
    return out;
  })()`, true), null, 1));

  console.log("\n=== 4. 浏览器缓存可用性 ===");
  console.log(JSON.stringify(await ev(`(async () => {
    try {
      const est = await navigator.storage.estimate();
      return { quotaMB: Math.round((est.quota || 0) / 1048576), usageMB: Math.round((est.usage || 0) / 1048576) };
    } catch (e) { return { err: e.message }; }
  })()`, true), null, 1));

  ws.close(); chrome.kill();
})();
