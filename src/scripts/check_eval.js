/* 动态状态评估端到端：首屏状态条 → 评估 → 首次基线 → 再评估 → 跨次差值 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const HTML = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html?__test=1";
const OUT = path.join(__dirname, "..", "shots");
fs.mkdirSync(OUT, { recursive: true });
const PORT = 9341;
const USERDIR = path.join(os.tmpdir(), "cdpe_" + Date.now());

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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run",
    "--no-default-browser-check", "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR, "--window-size=1520,940", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }
  console.log("Chromium:", ver["Browser"]);

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  const errors = [];
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      errors.push("console: " + m.params.args.map(a => a.value || a.description || "").join(" "));
    if (m.method === "Runtime.exceptionThrown")
      errors.push("pageerror: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  });
  const call = (method, params) => new Promise(res => { const id = ++msgId; pending[id] = res; ws.send({ id, method, params: params || {} }); });

  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: HTML });

  /* --- 测试登录：注册/登录 tester 后解锁数据，再跑后续断言 --- */
  await sleep(1700);
  await call("Runtime.evaluate", {
    expression: `(async () => {
      if (typeof __authTest === "undefined") return "no-hook";
      const accs = await __authTest.accounts();
      if (!accs.some(a => a.username === "tester")) {
        await __authTest.register("tester", "test-pass-123");
      }
      const l = await __authTest.login("tester", "test-pass-123");
      if (!l.ok) return "login-fail:" + l.error;
      await __authTest.boot({ migrated: false });
      return "ok";
    })()`,
    awaitPromise: true, returnByValue: true
  });
  await sleep(1500);

  await sleep(2200);

  const ev = async expr => {
    const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || r.exceptionDetails.text) };
    return r ? r.result.value : null;
  };
  const shot = async name => {
    const r = await call("Page.captureScreenshot", { format: "png" });
    if (r && r.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, "base64"));
  };

  /* 选中第一份档案（boot 已不再默认挂载） */
  await ev(`(() => { const s = document.getElementById("subjSel"); if(!s) return "noSel";
    s.value = "0"; s.dispatchEvent(new Event("change")); return "ok"; })()`);
  await sleep(400);

  /* 1. 首屏状态条 */
  const bar = await ev(`(() => {
    const b = document.getElementById("evalBar");
    return {
      exists: !!b,
      text: b ? b.textContent.replace(/\\s+/g, " ").trim().slice(0, 40) : "",
      urgent: b ? b.classList.contains("urgent") : false,
      afterTopbar: b ? b.previousElementSibling && b.previousElementSibling.className.indexOf("topbar") >= 0 : false
    };
  })()`);
  await shot("e1_evalbar.png");

  /* 2. 点「现在评估」→ 进入自评页 */
  await ev(`(() => { const b = document.querySelector("#evalBar .pbtn"); if(b) b.click(); return 1; })()`);
  await sleep(700);

  const q1 = await ev(`(() => {
    const cards = document.querySelectorAll("#iqList .iqcard");
    return {
      view: document.getElementById("viewIntake").classList.contains("show"),
      count: cards.length,
      ids: [...cards].map(c => c.dataset.qid),
      dims: [...cards].map(c => (c.querySelector(".iqdim")||{}).textContent),
      hasDeltaBox: !!document.getElementById("iqDelta")
    };
  })()`);
  await shot("e2_questions.png");

  /* 3. 快速填充 + 提交（第一次） */
  await ev(`(() => { document.getElementById("iqSample").click(); return 1; })()`);
  await sleep(200);
  await ev(`(() => { document.getElementById("iqRun").click(); return 1; })()`);
  await sleep(700);

  const first = await ev(`(() => {
    const d = document.getElementById("iqDelta");
    return {
      deltaText: d ? d.textContent.replace(/\\s+/g, " ").trim().slice(0, 40) : "",
      isFirst: d ? !!d.querySelector(".evd-first") : false,
      barGone: !document.getElementById("evalBar"),
      poolCount: (typeof allRecords === "function") ? allRecords().length : -1,
      mapRows: document.querySelectorAll("#iqMap table tr").length,
      verdict: document.querySelector("#iqJudge .ivv") ? document.querySelector("#iqJudge .ivv").textContent : ""
    };
  })()`);
  await shot("e3_first.png");

  /* 4. 第二次评估 */
  await ev(`(() => { startEval(); return 1; })()`);
  await sleep(700);
  const q2Ids = await ev(`[...document.querySelectorAll("#iqList .iqcard")].map(c => c.dataset.qid)`);

  await ev(`(() => { document.getElementById("iqSample").click(); return 1; })()`);
  await sleep(200);
  await ev(`(() => { document.getElementById("iqRun").click(); return 1; })()`);
  await sleep(700);

  const second = await ev(`(() => {
    const d = document.getElementById("iqDelta");
    return {
      rows: d ? d.querySelectorAll(".evd-row").length : -1,
      text: d ? d.textContent.replace(/\\s+/g, " ").trim().slice(0, 90) : "",
      poolCount: (typeof allRecords === "function") ? allRecords().length : -1,
      hasBadOrGood: d ? d.querySelectorAll(".evd-d").length : -1
    };
  })()`);
  await shot("e4_second.png");

  const sameIds = JSON.stringify(q1.ids.slice().sort()) === JSON.stringify(q2Ids.slice().sort());

  console.log("\n=== 首屏状态条 ==="); console.log(JSON.stringify(bar, null, 1));
  console.log("\n=== 第一轮问卷 ==="); console.log(JSON.stringify(q1, null, 1));
  console.log("\n=== 第一次评估 ==="); console.log(JSON.stringify(first, null, 1));
  console.log("\n=== 第二轮题目 id ==="); console.log(JSON.stringify(q2Ids));
  console.log("两轮题目完全相同:", sameIds);
  console.log("\n=== 第二次评估（应有差值）==="); console.log(JSON.stringify(second, null, 1));
  console.log("\n=== 运行时错误 ==="); console.log(errors.length ? errors : "无");

  const ok = errors.length === 0
    && bar.exists && bar.text.indexOf("还没有") >= 0 && bar.urgent && bar.afterTopbar
    && q1.view && q1.count === 15 && q1.hasDeltaBox
    && new Set(q1.dims).size === 3
    && first.isFirst && first.barGone && first.poolCount === 8 && first.mapRows === 4
    && first.verdict.length > 0
    && q2Ids.length === 15
    && !sameIds
    // 第二次评估是"更新当前档案"，档案池不应再增长
    && second.rows === 3 && second.hasBadOrGood === 3 && second.poolCount === first.poolCount;

  console.log("\n>>> " + (ok ? "动态评估端到端全部通过" : "存在未通过项"));
  ws.close(); chrome.kill();
})();
