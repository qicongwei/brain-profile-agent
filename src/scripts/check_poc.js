/* 验证 PoC 的 CDN 修复是否成立：
   在 file:// 页面上下文里确认 ①unpkg 的 ORT 运行时取得到 ②wasmPaths 能被改写生效
   不下载 483MB 权重，只验证「上次失败的那一环」 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PAGE = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/%E6%A8%A1%E5%9E%8BPoC.html";
const PORT = 9352;
const USERDIR = path.join(os.tmpdir(), "cdpp_" + Date.now());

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
    "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=swiftshader",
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
  });
  const call = (m, p) => new Promise(r => { const id = ++msgId; pending[id] = r; ws.send({ id, method: m, params: p || {} }); });
  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: PAGE });
  await sleep(1500);

  const ev = async (e, tmo) => {
    const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true, timeout: tmo || 60000 });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || "").slice(0, 200) };
    return r ? r.result.value : null;
  };

  console.log("页面标题:", await ev(`document.title`));
  console.log("关键 DOM:", await ev(`(() => ({
    loadBtn: !!document.getElementById("loadBtn"),
    deviceSel: !!document.getElementById("device"),
    logBox: !!document.getElementById("log"),
    scriptType: document.querySelector("script[type=module]") ? "module" : "none"
  }))()`));

  /* 核心测试：运行时可达性 + wasmPaths 改写 */
  const probe = await ev(`(async () => {
    const DIST = "https://unpkg.com/@huggingface/transformers@3.8.1/dist/";
    const out = { protocol: location.protocol, origin: location.origin, files: {}, tf: {} };

    for (const f of ["ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
      try {
        const r = await fetch(DIST + f, { method: "HEAD" });
        out.files[f] = r.status + " / " + (r.headers.get("content-type") || "?");
      } catch (e) { out.files[f] = "ERR: " + e.message.slice(0, 50); }
    }

    try {
      const TF = await import(DIST + "transformers.min.js");
      out.tf.version = TF.env.version;
      const onnx = TF.env.backends && TF.env.backends.onnx;
      out.tf.hasOnnx = !!onnx;
      out.tf.hasWasm = !!(onnx && onnx.wasm);
      out.tf.before = onnx && onnx.wasm ? String(onnx.wasm.wasmPaths) : "(无)";
      if (onnx && onnx.wasm) {
        onnx.wasm.wasmPaths = DIST;
        onnx.wasm.numThreads = 1;
        out.tf.after = onnx.wasm.wasmPaths;
        out.tf.numThreads = onnx.wasm.numThreads;
      }
      /* 动态 import 一次，证明 file:// 下能加载跨域 .mjs（上次就死在这一步） */
      try {
        const m = await import(DIST + "ort-wasm-simd-threaded.jsep.mjs");
        out.tf.jsepImport = "OK keys=" + Object.keys(m).slice(0, 4).join(",");
      } catch (e) { out.tf.jsepImport = "ERR: " + e.message.slice(0, 90); }
    } catch (e) {
      out.tf.error = e.message.slice(0, 160);
    }
    return out;
  })()`, 90000);

  console.log("\n=== CDN 修复验证 ===");
  console.log(JSON.stringify(probe, null, 1));

  /* 第二步：只下 tokenizer（约 6.7 MB），验证 chat 模板是否真的生效 */
  const tpl = await ev(`(async () => {
    const DIST = "https://unpkg.com/@huggingface/transformers@3.8.1/dist/";
    const TF = await import(DIST + "transformers.min.js");
    TF.env.allowLocalModels = false;
    TF.env.allowRemoteModels = true;
    TF.env.remoteHost = "https://www.modelscope.cn/models/";
    TF.env.remotePathTemplate = "{model}/resolve/master/";
    const tk = await TF.AutoTokenizer.from_pretrained("onnx-community/Qwen2.5-0.5B-Instruct");
    const msgs = [
      { role: "system", content: "你是简洁的助手，回答控制在两句以内。" },
      { role: "user", content: "早点休息" }
    ];
    let text = "(err)";
    try { text = tk.apply_chat_template(msgs, { tokenize: false }); }
    catch (e) { text = "ERR: " + e.message; }
    let ids = null;
    try { ids = tk.encode(text); } catch (e) {}
    return {
      hasChatTemplate: !!tk.chat_template,
      eos: tk.eos_token || null,
      nTokens: ids ? ids.length : null,
      rendered: String(text).slice(0, 420)
    };
  })()`, 120000);

  console.log("\n=== chat 模板验证 ===");
  console.log(JSON.stringify(tpl, null, 1));

  console.log("\n=== 运行时错误 ===");
  console.log(errors.length ? errors : "无");

  const f = (probe && probe.files) || {};
  const tf = (probe && probe.tf) || {};
  const ok = errors.length === 0
    && String(f["ort-wasm-simd-threaded.jsep.mjs"] || "").startsWith("200")
    && String(f["ort-wasm-simd-threaded.jsep.wasm"] || "").startsWith("200")
    && tf.hasWasm === true
    && String(tf.after || "") === "https://unpkg.com/@huggingface/transformers@3.8.1/dist/"
    && String(tf.jsepImport || "").startsWith("OK");

  console.log("\n>>> " + (ok ? "CDN 修复生效：jsep 运行时可达且 wasmPaths 已改写" : "仍有问题，见上方明细"));
  ws.close(); chrome.kill();
})();
