/**
 * 离线验证：CDP 全网络阻断，跑完整流程，监听所有网络请求。
 * 目的：证明「离线单文件」在真断网下功能完整，且不发任何网络请求。
 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const HTML = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html?__test=1";
const PORT = 9338;
const USERDIR = path.join(os.tmpdir(), "cdpOff_" + Date.now());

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
  let msgId = 0; const pending = {};
  const netRequests = [];    // 所有网络请求
  const netFailures = [];    // 被阻断的请求
  const blocked = [];        // 被我们主动拦截的
  const errors = [];

  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
    if (m.method === "Network.requestWillBeSent") {
      netRequests.push({ url: m.params.request.url, type: m.params.type });
    }
    if (m.method === "Network.loadingFailed") {
      netFailures.push({ error: m.params.errorText, blocked: m.params.blockedReason || "" });
    }
    if (m.method === "Network.requestIntercepted") {
      // 除 file:// 外一律阻断，并记录
      const u = m.params.request.url;
      if (u.startsWith("file://") || u.startsWith("data:") || u.startsWith("blob:")) {
        ws.send({ id: ++msgId, method: "Network.continueInterceptedRequest", params: { interceptionId: m.params.interceptionId } });
      } else {
        blocked.push(u);
        ws.send({ id: ++msgId, method: "Network.continueInterceptedRequest",
          params: { interceptionId: m.params.interceptionId, errorReason: "InternetDisconnected" } });
      }
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      errors.push("console: " + m.params.args.map(a => a.value || a.description || "").join(" "));
    if (m.method === "Runtime.exceptionThrown")
      errors.push("pageerror: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  });
  const call = (method, params) => new Promise(res => { const id = ++msgId; pending[id] = res; ws.send({ id, method, params: params || {} }); });

  await call("Runtime.enable");
  await call("Page.enable");
  await call("Network.enable");

  // ---- 关键：开启请求拦截，非 file:// 一律断开 ----
  await call("Network.setRequestInterception", { patterns: [{ urlPattern: "*" }] });
  console.log("\n[拦截已开启] 除 file:// 外所有网络请求将被强制断开\n");

  // 同时用 emulateNetworkConditions 模拟离线，双保险
  await call("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
  });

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

  /* 选中第一份档案（boot 已不再默认挂载） */
  await ev(`(() => { const s = document.getElementById("subjSel"); if(!s) return "noSel";
    s.value = "0"; s.dispatchEvent(new Event("change")); return "ok"; })()`);
  await sleep(400);

  console.log("=== 1. 页面加载与初始状态（离线）===");
  const init = await ev(`(() => {
    const q = s => document.querySelector(s);
    const n = s => { const e = q(s); return e ? e.children.length : -1; };
    return {
      tabs: document.querySelectorAll(".tab[data-view]").length,
    moreItems: document.querySelectorAll("#moreMenu .moreitem").length,
      subjOptions: q("#subjSel") ? q("#subjSel").options.length : -1,
      modeBadge: q("#modeBadge") ? q("#modeBadge").textContent : "MISSING",
      metrics: n("#metrics"),
      chatMsgs: n("#msgs"),
      onLine: navigator.onLine
    };
  })()`);
  console.log(JSON.stringify(init, null, 2));

  console.log("\n=== 2. 对话（离线规则引擎）===");
  await ev(`(() => { document.getElementById("inp").value="今晚学不动了，但明天要交作业"; document.getElementById("send").click(); return "ok"; })()`);
  await sleep(1500);
  const chat = await ev(`(() => {
    const q = s => document.querySelector(s);
    const last = q("#msgs") && q("#msgs").lastElementChild ? q("#msgs").lastElementChild.textContent.replace(/\\s+/g," ").slice(0,90) : "";
    return { msgs: q("#msgs").children.length, last, flow: q("#flow").children.length };
  })()`);
  console.log(JSON.stringify(chat, null, 2));

  console.log("\n=== 3. 八视图逐个打开（离线）===");
  const views = {};
  for (const v of ["prompt", "intake", "import", "trend", "test", "patrol", "kb", "demo"]) {
    await ev(`switchView("${v}"); "ok"`);
    await sleep(450);
    views[v] = await ev(`(() => {
      const ids = { prompt:"#viewPrompt", intake:"#viewIntake", import:"#viewImport",
                    trend:"#viewTrend", test:"#viewTest", patrol:"#viewPatrol",
                    kb:"#viewKb", demo:"#viewDemo" };
      const el = document.querySelector(ids["${v}"]);
      if (!el) return false;
      // demo 视图用 .hide 切换，其余用 .show
      return "${v}" === "demo" ? !el.classList.contains("hide") : el.classList.contains("show");
    })()`);
  }
  console.log(JSON.stringify(views, null, 2));
  // 知识库内容离线可读
  const kbOffline = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { navBtns: document.querySelectorAll("#kbNav button").length,
             articleLen: q("#kbArticle") ? q("#kbArticle").innerHTML.length : -1 };
  })()`);
  console.log("知识库离线内容:", JSON.stringify(kbOffline));

  console.log("\n=== 4. 自评问卷生成（离线）===");
  await ev(`switchView("intake"); "ok"`);
  await sleep(500);
  await ev(`document.getElementById("iqSample").click(); "ok"`);
  await sleep(200);
  await ev(`document.getElementById("iqRun").click(); "ok"`);
  await sleep(700);
  const intake = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { verdict: q("#iqJudge") && q("#iqJudge").querySelector(".ivv") ? q("#iqJudge").querySelector(".ivv").textContent : "",
             flowSteps: q("#iqJudge") ? q("#iqJudge").querySelectorAll(".fl").length : -1 };
  })()`);
  console.log(JSON.stringify(intake, null, 2));

  console.log("\n=== 5. 提示词工程链路演示（离线）===");
  await ev(`switchView("prompt"); "ok"`);
  await sleep(400);
  await ev(`document.getElementById("runPipe").click(); "ok"`);
  await sleep(5200);   // 9 步 × ~500ms + 余量
  const pipe = await ev(`(() => {
    const q = s => document.querySelector(s);
    const r = q("#pipeResult");
    return { shown: r ? r.classList.contains("show") : false, len: r ? r.textContent.length : -1,
             stepsActivated: document.querySelectorAll("#pipeline .pstep").length };
  })()`);
  console.log(JSON.stringify(pipe, null, 2));

  console.log("\n=== 6. 测试面板全量跑（离线）===");
  await ev(`switchView("test"); "ok"`);
  await sleep(450);
  await ev(`document.getElementById("testRun").click(); "ok"`);
  await sleep(4500);
  const test = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { okCount: document.querySelectorAll(".tstat.ok").length,
             badCount: document.querySelectorAll(".tstat.bad").length,
             stat: q("#testStat") ? q("#testStat").textContent.slice(0,60) : "" };
  })()`);
  console.log(JSON.stringify(test, null, 2));

  console.log("\n=== 7. 在线模式尝试（离线应明确降级，不静默失败）===");
  const onlineTry = await ev(`(async () => {
    try {
      if (typeof LLM_CONFIG !== "undefined") {
        LLM_CONFIG.mode = "online";
        LLM_CONFIG.apiKey = "sk-offline-test-fake";
      }
      const base = LLM_CONFIG.baseUrl;
      // callLLM 设计为不抛异常，返回 {ok:false,error}
      const out = await callLLM([{role:"user", content:"hi"}]);
      // 完整走 reason()，看降级说明是否透传
      const rr = await reason("今晚学不动了", currentSubj);
      LLM_CONFIG.mode = "offline";
      LLM_CONFIG.apiKey = "";
      return {
        baseUrl: base,
        callOk: out.ok,
        callErr: out.error ? String(out.error).slice(0,70) : null,
        reasonHasTrace: typeof rr.trace === "string" && rr.trace.length > 0,
        reasonMentionsDegrade: /降级|失败|离线/.test(rr.trace || "")
      };
    } catch(e) { return { err: String(e).slice(0,90) }; }
  })()`);
  console.log(JSON.stringify(onlineTry, null, 2));

  ws.close(); chrome.kill();

  console.log("\n" + "=".repeat(60));
  console.log("  网络行为审计结果");
  console.log("=".repeat(60));
  const fileReqs = netRequests.filter(r => r.url.startsWith("file://"));
  const externalReqs = netRequests.filter(r => !r.url.startsWith("file://") && !r.url.startsWith("data:") && !r.url.startsWith("blob:"));
  // 第 7 步我们「主动」切到在线模式并调用 callLLM，这部分请求是测试自身制造的
  const testInduced = externalReqs.filter(r => r.url.includes("api.deepseek.com"));
  const baselineReqs = externalReqs.length - testInduced.length;

  console.log("总请求数            :", netRequests.length);
  console.log("  file:// 本地请求  :", fileReqs.length, "(加载自身 HTML)");
  console.log("  外部请求(总计)    :", externalReqs.length);
  console.log("    ├ 测试第7步主动触发:", testInduced.length, "(在线模式演练，非默认行为)");
  console.log("    └ 正常使用下外部请求:", baselineReqs, baselineReqs === 0 ? "  ✓ 零外联" : "  <<< 注意");
  console.log("  被强制拦截          :", blocked.length);
  console.log("网络失败事件        :", netFailures.length);
  console.log("运行时错误          :", errors.length ? errors : "无");

  console.log("\n=== 判定 ===");
  const pass = baselineReqs === 0
    && errors.length === 0
    && init.tabs === 5 && init.moreItems === 3 && init.subjOptions === 8 && init.modeBadge.includes("离线")
    && chat.msgs >= 3 && chat.flow > 0
    && Object.values(views).every(Boolean)
    && kbOffline.navBtns === 7 && kbOffline.articleLen > 300
    && intake.flowSteps > 0
    && pipe.shown && pipe.len > 0
    && test.okCount === 17 && test.badCount === 0
    // 断网下在线调用应明确失败并降级（callLLM 返回 ok:false）
    && onlineTry.callOk === false
    && onlineTry.reasonMentionsDegrade === true;

  console.log(pass ? ">>> 离线完整性验证全部通过" : ">>> 存在未通过项");
  if (baselineReqs > 0) console.log("异常外部请求:", externalReqs);
  if (onlineTry.callOk !== false) console.log("警告：断网下在线调用未失败，可能静默吞错");
  if (!pipe.shown) console.log("警告：提示词链路演示未完成");
  process.exit(pass ? 0 : 1);
})();
