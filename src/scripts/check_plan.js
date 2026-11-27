/* 计划评审端到端：真实浏览器里走完「说一句话 → 确认 → 评审 → 坚持原计划」 */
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
const PORT = 9339;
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

  await sleep(2000);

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

  /* 1. 说一句计划 */
  await ev(`(() => { const i = document.querySelector("#inp"); i.value = "今晚7点到11点写数学，然后背50个单词"; send(i.value); return 1; })()`);
  await sleep(1300);

  const confirm = await ev(`(() => {
    const q = s => document.querySelector(s);
    return {
      hasBox: !!q(".pcbox"),
      start: q("#pcStart") ? q("#pcStart").value : "",
      end: q("#pcEnd") ? q("#pcEnd").value : "",
      tasks: q("#pcTasks") ? q("#pcTasks").value : "",
      hasBtn: !!q(".pcbtns .pbtn")
    };
  })()`);
  await shot("p1_confirm.png");

  /* 2. 点评审 */
  await ev(`(() => { const b = document.querySelector(".pcbtns .pbtn"); if(b) b.click(); return 1; })()`);
  await sleep(900);

  const result = await ev(`(() => {
    const q = s => document.querySelector(s);
    const msgs = document.querySelectorAll("#msgs .msg");
    const last = msgs[msgs.length - 1];
    return {
      badge: last.querySelector(".vbadge") ? last.querySelector(".vbadge").textContent.replace(/\\s+/g, " ").trim().slice(0, 42) : "",
      issues: last.querySelectorAll(".pissue").length,
      tables: last.querySelectorAll("table").length,
      changes: last.querySelectorAll(".pchg li").length,
      hasAccept: !!last.querySelector(".pfoot"),
      text: last.textContent.replace(/\\s+/g, " ").slice(0, 180)
    };
  })()`);
  await shot("p2_review.png");

  /* 3. 坚持原计划 */
  const insist = await ev(`(() => {
    const btns = [...document.querySelectorAll("#msgs .pfoot .pbtn")];
    const t = btns.find(b => b.textContent.indexOf("坚持") >= 0);
    if (t) t.click();
    const msgs = document.querySelectorAll("#msgs .msg");
    const last = msgs[msgs.length - 1];
    const foot = last.querySelector(".pfoot");
    return { clicked: !!t, footAfter: foot ? foot.textContent.replace(/\\s+/g, " ").slice(0, 46) : "已替换" };
  })()`);

  /* 4. 不该被误判的句子仍然走原逻辑 */
  const notPlan = await ev(`(() => {
    send("我学不动了");
    return 1;
  })()`);
  await sleep(1400);
  const judgeStill = await ev(`(() => {
    const msgs = document.querySelectorAll("#msgs .msg");
    const last = msgs[msgs.length - 1];
    return {
      hasPcBox: !!last.querySelector(".pcbox"),
      badge: last.querySelector(".vbadge") ? last.querySelector(".vbadge").textContent.replace(/\\s+/g, " ").trim().slice(0, 34) : ""
    };
  })()`);

  console.log("\n=== 确认卡片 ==="); console.log(JSON.stringify(confirm, null, 1));
  console.log("\n=== 评审结果 ==="); console.log(JSON.stringify(result, null, 1));
  console.log("\n=== 坚持原计划 ==="); console.log(JSON.stringify(insist, null, 1));
  console.log("\n=== 「我学不动了」仍走判定 ==="); console.log(JSON.stringify(judgeStill, null, 1));
  console.log("\n=== 运行时错误 ==="); console.log(errors.length ? errors : "无");

  const ok = errors.length === 0
    && confirm.hasBox && confirm.hasBtn
    && confirm.start === "19:00" && confirm.end === "23:00"
    && confirm.tasks.indexOf("数学") >= 0
    && result.badge.indexOf("不适合") >= 0
    && result.issues >= 2 && result.tables === 2 && result.changes >= 2
    && result.hasAccept
    && insist.clicked
    && !judgeStill.hasPcBox
    && judgeStill.badge.indexOf("判定结论") >= 0;

  console.log("\n>>> " + (ok ? "计划评审端到端全部通过" : "存在未通过项"));
  ws.close(); chrome.kill();
})();
