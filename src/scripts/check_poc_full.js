/* 完整链路验证：在真实浏览器里从 ModelScope 下载模型 → 建 ONNX 会话 → 生成 token
   用 WASM 单线程（headless 无真 GPU），只求证明「链路通」，不追求速度 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PAGE = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/%E6%A8%A1%E5%9E%8BPoC.html";
const DEVICE = process.argv[2] || 'wasm';
const DTYPE  = process.argv[3] || 'q4';
const MODEL  = process.argv[4] || 'onnx-community/Qwen2.5-0.5B-Instruct';
const PORT = DEVICE === 'webgpu' ? 9361 : (MODEL.indexOf('Llama') >= 0 ? 9366 : 9356);
const USERDIR = path.join(os.tmpdir(), "cdpf_" + Date.now());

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
    "--enable-unsafe-webgpu", "--use-angle=swiftshader",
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
  await sleep(1200);

  const ev = async (e, tmo) => {
    const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true, timeout: tmo || 30000 });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || "").slice(0, 300) };
    return r ? r.result.value : null;
  };

  /* 启动后台任务：把状态挂在 window 上，主进程轮询 */
  const started = await ev(`(() => {
    const DIST = "https://unpkg.com/@huggingface/transformers@3.8.1/dist/";
    const S = window.__poc = { phase: "init", idx: 0, file: "", pct: 0, msg: "", logs: [], done: false, error: null, result: null };
    const push = m => { S.logs.push(m); if (S.logs.length > 60) S.logs.shift(); };

    (async () => {
      try {
        S.phase = "import";
        const TF = await import(DIST + "transformers.min.js");
        TF.env.backends.onnx.wasm.wasmPaths = DIST;
        TF.env.backends.onnx.wasm.numThreads = 1;
        TF.env.allowLocalModels = false;
        TF.env.allowRemoteModels = true;
        TF.env.remoteHost = "https://www.modelscope.cn/models/";
        TF.env.remotePathTemplate = "{model}/resolve/master/";
        TF.env.useBrowserCache = true;
        push("transformers " + TF.env.version + " 就绪，wasmPaths=" + TF.env.backends.onnx.wasm.wasmPaths.slice(0, 52));

        S.phase = "download";
        const t0 = performance.now();
        const pipe = await TF.pipeline("text-generation", "${MODEL}", {
          device: "${DEVICE}", dtype: "${DTYPE}",
          progress_callback: p => {
            if (p.status === "progress") {
              if (p.file !== S.file) { S.file = p.file || ""; S.idx++; push("下载 " + S.file); }
              S.pct = p.total ? Math.round(p.loaded / p.total * 100) : 0;
            } else if (p.status === "done" && p.file) { push("完成 " + p.file); }
            else if (p.status === "ready") { S.phase = "session"; push("建会话…"); }
          }
        });
        const dl = ((performance.now() - t0) / 1000).toFixed(1);
        push("模型就绪，耗时 " + dl + "s");

        S.phase = "generate";
        const g0 = performance.now();
        let n = 0;
        const out = await pipe(
          [{ role: "system", content: "简洁回答。" }, { role: "user", content: "用一句话说明「假性疲劳」是什么意思。" }],
          { max_new_tokens: 24, do_sample: false, callback_function: () => { n++; } }
        );
        const gt = ((out && out[0] && out[0].generated_text) || []);
        const last = Array.isArray(gt) ? (gt[gt.length - 1] || {}) : {};
        S.result = {
          text: (typeof last === "string" ? last : (last.content || "")).slice(0, 300),
          tokens: n,
          secs: +((performance.now() - g0) / 1000).toFixed(2),
          tps: +(n / ((performance.now() - g0) / 1000)).toFixed(2),
          loadSecs: +dl
        };
        push("生成完成 " + n + " tokens / " + S.result.secs + "s");
        S.phase = "done";
      } catch (e) {
        S.error = (e && e.message ? e.message : String(e)).slice(0, 400);
        push("失败：" + S.error);
      } finally {
        S.done = true;
      }
    })();
    return "started";
  })()`, 20000);
  console.log("启动:", started);

  /* 轮询 */
  let last = "";
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const st = await ev(`(() => { const S = window.__poc; return { phase:S.phase, idx:S.idx, file:S.file, pct:S.pct, done:S.done, error:S.error, result:S.result, tail:S.logs.slice(-3) }; })()`);
    const line = st && !st.__err
      ? st.phase + " | 文件#" + st.idx + " | " + (st.file || "").slice(0, 46) + " " + (st.pct || 0) + "%"
      : "状态读取失败 " + JSON.stringify(st);
    if (line !== last) { console.log("[" + (i * 5 + 5) + "s] " + line); last = line; }
    if (st && st.done) {
      console.log("\n=== 结果 ===");
      console.log(JSON.stringify(st, null, 1));
      break;
    }
  }

  console.log("\n=== 运行时错误 ===");
  console.log(errors.length ? errors.slice(0, 5) : "无");

  const st = await ev(`(() => { const S = window.__poc; return { done:S.done, error:S.error, result:S.result, logs:S.logs }; })()`);
  const ok = st && st.done && !st.error && st.result && st.result.tokens > 0 && st.result.text.length > 0;
  console.log("\n>>> " + (ok ? "完整链路打通：下载 → 建会话 → 生成 token" : "未完成，见上方进度与错误"));

  ws.close(); chrome.kill();
})();
