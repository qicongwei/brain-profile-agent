/**
 * 本地模型探针驱动
 * ------------------------------------------------------------
 * 关键：必须「有头」启动 Chrome。
 *   headless 模式下 navigator.gpu.requestAdapter() 拿不到真显卡，
 *   测出来的速度和输出都不代表用户机器，没有参考价值。
 *
 * 用法：
 *   node probe_local.js                       默认 webgpu:q4f16,wasm:q4f16
 *   node probe_local.js wasm:q4f16            只测一项
 *   node probe_local.js webgpu:q4f16 --model qwen2.5-1.5b
 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9341;
const USERDIR = path.join(os.tmpdir(), "cdp_probe_" + Date.now());
const BASE = "http://127.0.0.1:8765";

const args = process.argv.slice(2);
const planArg = args.find(a => /^(webgpu|wasm):/.test(a));
const mi = args.indexOf("--model");
const MODEL = mi >= 0 ? args[mi + 1] : "qwen2.5-0.5b";
const ni = args.indexOf("--n");
const N = ni >= 0 ? args[ni + 1] : "48";
const ti = args.indexOf("--threads");
const THREADS = ti >= 0 ? args[ti + 1] : "";
const plan = planArg || "webgpu:q4f16,wasm:q4f16";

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
  // 有头启动：不加 --headless，也不加 --disable-gpu
  const chrome = spawn(CHROME, [
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR,
    "--window-size=1200,900", "--window-position=40,40",
    "--enable-unsafe-webgpu",
    "about:blank"
  ], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 80; i++) {
    try { ver = await getJSON("/json/version"); break; } catch { await sleep(250); }
  }
  if (!ver) { console.error("Chrome 启动失败"); chrome.kill(); process.exit(1); }

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);

  let id = 0;
  const pending = new Map();
  ws.onMessage(raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send({ id: mid, method, params });
  });

  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Console.enable");

  // 转发页面 console，便于看进度
  ws.onMessage(raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.method === "Runtime.consoleAPICalled") {
      const t = (msg.params.args || []).map(a =>
        a.value !== undefined ? String(a.value) : (a.description || "")).join(" ");
      if (t) console.log("   [page]", t.slice(0, 200));
    }
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      console.log("   [异常]", d.text, (d.exception && d.exception.description || "").slice(0, 300));
    }
  });

  const ev = async (expr, awaitPromise = true) => {
    const r = await cmd("Runtime.evaluate", {
      expression: expr, returnByValue: true, awaitPromise
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result && r.result.value;
  };

  const url = `${BASE}/_probe_local.html?m=${MODEL}&plan=${encodeURIComponent(plan)}&n=${N}`
    + (THREADS ? "&threads=" + THREADS : "") + "&stream=1";
  console.log("打开:", url);
  await cmd("Page.navigate", { url });

  const t0 = Date.now();
  let done = false;
  while (Date.now() - t0 < 15 * 60 * 1000) {
    await sleep(3000);
    try {
      done = await ev("!!window.__DONE");
      if (done) break;
      const st = await ev(`(() => {
        const el = document.getElementById("out");
        const last = el && el.lastElementChild;
        return last ? last.textContent.replace(/\\s+/g," ").slice(0,110) : "…";
      })()`);
      console.log("   [%ds] %s", Math.round((Date.now() - t0) / 1000), st);
    } catch (e) { /* 页面还在加载 */ }
  }

  const result = await ev("JSON.stringify(window.__RESULT || {})");
  fs.writeFileSync(path.join(__dirname, "..", "shots", "_probe_result.json"),
                   result || "{}", "utf8");

  console.log("\n=== 结果 ===");
  const r = JSON.parse(result || "{}");
  console.log("环境:", JSON.stringify(r.env, null, 2));
  (r.runs || []).forEach(x => {
    console.log("\n--- %s/%s ---", x.device, x.dtype);
    console.log("  加载: %s s", x.loadMs != null ? (x.loadMs / 1000).toFixed(1) : "-");
    console.log("  首次: %s s / %s 字符  (%s 字符/s)",
      x.genMs != null ? (x.genMs / 1000).toFixed(2) : "-",
      (x.text || "").length, x.charsPerSec);
    if (x.warmMs) console.log("  预热后: %s s  (%s 字符/s)",
      (x.warmMs / 1000).toFixed(2),
      ((x.text || "").length / (x.warmMs / 1000)).toFixed(1));
    console.log("  退化: %s", x.degenerate);
    console.log("  输出: %s", (x.text || "").slice(0, 160).replace(/\n/g, " "));
    if (x.error) console.log("  错误: %s", x.error);
  });

  ws.close();
  chrome.kill();
  process.exit(0);
})().catch(e => { console.error("失败:", e.message); process.exit(1); });
