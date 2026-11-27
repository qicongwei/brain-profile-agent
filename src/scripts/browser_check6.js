/**
 * 真实浏览器验证（六视图版）：启动 Chromium headless，走 CDP
 * 覆盖：对话演示 / 提示词工程 / 数据导入 / 状态趋势 / 测试面板 / 主动巡检
 */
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

const PORT = 9334;
const USERDIR = path.join(os.tmpdir(), "cdp6_" + Date.now());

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
  const chrome = spawn(CHROME, ["--headless=new","--disable-gpu","--no-first-run",
    "--no-default-browser-check","--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR,"--window-size=1520,940","about:blank"], { stdio: "ignore" });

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

  await sleep(1800);

  const ev = async expr => {
    const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || r.exceptionDetails.text) };
    return r ? r.result.value : null;
  };
  const shot = async name => {
    const r = await call("Page.captureScreenshot", { format: "png" });
    if (r && r.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, "base64"));
  };

  /* ---- 1. 初始状态 ---- */
  const init = await ev(`(() => {
    const q = s => document.querySelector(s);
    const n = s => { const e = q(s); return e ? e.children.length : -1; };
    return {
      tabs: document.querySelectorAll(".tab[data-view]").length,
    moreItems: document.querySelectorAll("#moreMenu .moreitem").length,
      metrics: n("#metrics"), subjOptions: q("#subjSel") ? q("#subjSel").options.length : -1,
      modeBadge: q("#modeBadge") ? q("#modeBadge").textContent : "MISSING",
      sysPrompt: q("#sysPromptText") ? q("#sysPromptText").textContent.length : -1,
      msgs: n("#msgs")
    };
  })()`);
  await shot("v6_01_demo.png");

  /* ---- 2. 提示词工程 ---- */
  await ev(`switchView("prompt"); "ok"`);
  await sleep(400);
  const prompt = await ev(`(() => {
    const q = s => document.querySelector(s);
    const n = s => { const e = q(s); return e ? e.children.length : -1; };
    return { visible: q("#viewPrompt").classList.contains("show"),
             preproc: n("#preprocList"), fewshot: n("#fewshotList"), constraints: n("#constraintList"),
             pipeline: n("#pipeline"), params: n("#paramList"),
             designNotes: q("#designNotes") ? q("#designNotes").querySelectorAll("details.dnote").length : -1,
             dnOpenable: q("#designNotes") ? q("#designNotes").querySelector(".dnote") ? true : false : false };
  })()`);
  await shot("v6_02_prompt.png");

  /* ---- 3. 数据导入 ---- */
  await ev(`switchView("import"); "ok"`);
  await sleep(500);
  const impBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { visible: q("#viewImport").classList.contains("show"),
             hasTa: !!q("#impText"), hasBtn: !!q("#impRun"), bodyLen: q("#importBody").innerHTML.length };
  })()`);
  // 填入示例并运行
  await ev(`document.getElementById("impSample").click(); "ok"`);
  await sleep(200);
  await ev(`document.getElementById("impRun").click(); "ok"`);
  await sleep(700);
  const impAfter = await ev(`(() => {
    const q = s => document.querySelector(s);
    const feed = q("#impFeed");
    const judge = q("#impJudge");
    return {
      feed: feed ? feed.textContent.trim().slice(0,110) : "",
      feedOk: feed ? feed.className : "",
      mapRows: judge ? judge.querySelectorAll(".imptable tr").length : -1,
      verdict: judge ? (judge.querySelector(".ivv") ? judge.querySelector(".ivv").textContent : "") : "",
      flowSteps: judge ? judge.querySelectorAll(".fl").length : -1
    };
  })()`);
  await shot("v6_03_import.png");

  /* ---- 3b. 数据管理：档案池增删 / 上传 / 持久化 ---- */
  const poolBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { rows: document.querySelectorAll("#poolList .prow").length,
             hasDrop: !!q("#upZone"), hasRestore: !!q("#poolRestore"), hasClear: !!q("#poolClearAdded"),
             subjOpts: q("#subjSel") ? q("#subjSel").options.length : -1 };
  })()`);

  // 删除第一条档案
  await ev(`(() => { const b=document.querySelector("#poolList .prow button[data-act=del]"); if(b) b.click(); return "ok"; })()`);
  await sleep(400);
  const poolAfterDel = await ev(`(() => ({
    rows: document.querySelectorAll("#poolList .prow").length,
    subjOpts: document.querySelector("#subjSel").options.length
  }))()`);

  // 上传 CSV（内存 File）
  const upCsv = await ev(`(async () => {
    const csv = "疲劳度,专注潜能,压力指数\\n22,91,28\\n70,45,66\\n";
    const f = new File([csv], "demo.csv", { type: "text/csv" });
    await handleUpload([f], document.getElementById("upFeed"));
    return { rows: document.querySelectorAll("#poolList .prow").length,
             feed: document.getElementById("upFeed").textContent.replace(/\\s+/g," ").slice(0,140) };
  })()`);

  // 上传 JSON（内存 File）
  const upJson = await ev(`(async () => {
    const j = JSON.stringify({ 疲劳度: 55, 专注潜能: 80, 压力指数: 30 });
    const f = new File([j], "one.json", { type: "application/json" });
    await handleUpload([f], document.getElementById("upFeed"));
    return { rows: document.querySelectorAll("#poolList .prow").length };
  })()`);

  // 上传旧版 .xls（伪造 OLE2 魔数）→ 应给出「另存为」指引
  const upXls = await ev(`(async () => {
    const head = new Uint8Array([0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1,0,0,0,0]);
    const f = new File([head], "eeg.xls", { type: "application/vnd.ms-excel" });
    await handleUpload([f], document.getElementById("upFeed"));
    return { msg: document.getElementById("upFeed").textContent.replace(/\\s+/g," ").slice(0,180) };
  })()`);

  // 持久化：数据现在加密存进 vault（IndexedDB），旧的明文键必须为空
  await sleep(700);   // 等防抖落盘
  const persist = await ev(`(async () => {
    const rec = await new Promise(res => {
      const r = indexedDB.open("bbpp.vault");
      r.onsuccess = () => {
        const db = r.result;
        const tx = db.transaction("data", "readonly");
        const q = tx.objectStore("data").get(AUTH.user + ":pool");
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => res(null);
      };
      r.onerror = () => res(null);
    });
    return {
      legacyGone: localStorage.getItem("bbpp.pool.v2") === null,
      cipher: !!rec,
      hasCt: !!(rec && rec.ct),
      inMemory: _overlay.added.length + "/" + _overlay.removed.length
    };
  })()`);

  // 恢复默认
  await ev(`(() => { document.getElementById("poolRestore").click(); return "ok"; })()`);
  await sleep(500);
  await sleep(700);
  const poolRestored = await ev(`(async () => {
    const rec = await new Promise(res => {
      const r = indexedDB.open("bbpp.vault");
      r.onsuccess = () => {
        const db = r.result;
        const tx = db.transaction("data", "readonly");
        const q = tx.objectStore("data").get(AUTH.user + ":pool");
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => res(null);
      };
      r.onerror = () => res(null);
    });
    return { rows: document.querySelectorAll("#poolList .prow").length,
             subjOpts: document.querySelector("#subjSel").options.length,
             stored: _overlay.added.length + "/" + _overlay.removed.length,
             cipher: !!rec };
  })()`);
  await shot("v6_03b_data.png");

  // 空态：此时未选中任何档案，面板应显示"还没有你的数据"
  const emptyBox = await ev(`(() => {
    const nb = document.querySelector("#nativeBox");
    const mt = document.querySelector("#metrics");
    return {
      tiles: nb ? nb.querySelectorAll(".nattile").length : -1,
      dashMetrics: mt ? (mt.textContent.match(/—/g) || []).length : -1,
      text: nb ? nb.textContent.replace(/\\s+/g," ").slice(0, 40) : ""
    };
  })()`);

  // 双轨面板：选中内置档案后应展示完整原生指标（脑区分值 + 思维类型折叠）
  await ev(`(() => { const s=document.getElementById("subjSel"); s.value="0"; s.dispatchEvent(new Event("change")); return "ok"; })()`);
  await sleep(400);
  const nativeBox = await ev(`(() => {
    const q = s => document.querySelector(s);
    const nb = q("#nativeBox");
    return { exists: !!nb,
             tiles: nb ? nb.querySelectorAll(".nattile").length : -1,
             bands: nb ? nb.querySelectorAll(".band").length : -1,
             fold: nb ? nb.querySelectorAll("details.natfold").length : -1,
             text: nb ? nb.textContent.replace(/\\s+/g," ").slice(0,100) : "" };
  })()`);

  /* ---- 3.5 状态自评（无数据冷启动通道）---- */
  await ev(`switchView("intake"); "ok"`);
  await sleep(600);
  const intakeBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { visible: q("#viewIntake").classList.contains("show"),
             bodyLen: q("#intakeBody") ? q("#intakeBody").innerHTML.length : -1,
             questions: q(".iqlist") ? q(".iqlist").querySelectorAll(".iqcard").length : -1,
             radios: q(".iqlist") ? q(".iqlist").querySelectorAll("input[type=radio]").length : -1,
             hasRun: !!q("#iqRun"), hasDlg: !!q("#dlgRun") };
  })()`);
  // 快速填充「累但专注」并生成档案
  await ev(`document.getElementById("iqSample").click(); "ok"`);
  await sleep(250);
  const intakeFilled = await ev(`(() => {
    return { checked: document.querySelectorAll(".iqlist input[type=radio]:checked").length,
             count: document.getElementById("iqCount") ? document.getElementById("iqCount").textContent : "" };
  })()`);
  await ev(`document.getElementById("iqRun").click(); "ok"`);
  await sleep(700);
  const intakeAfter = await ev(`(() => {
    const q = s => document.querySelector(s);
    const j = q("#iqJudge");
    return {
      feed: q("#iqFeed") ? q("#iqFeed").textContent.trim().slice(0,100) : "",
      feedOk: q("#iqFeed") ? q("#iqFeed").className : "",
      mapRows: q("#iqMap") ? q("#iqMap").querySelectorAll("tr").length : -1,
      verdict: j && j.querySelector(".ivv") ? j.querySelector(".ivv").textContent : "",
      flowSteps: j ? j.querySelectorAll(".fl").length : -1,
      selfTag: q("#iqMap") ? /\\(自评\\)|self-report/.test(q("#iqMap").innerHTML) : false
    };
  })()`);
  await shot("v6_03b_intake.png");
  // 对话式探针
  await ev(`document.getElementById("dlgSample").click(); "ok"`);
  await sleep(200);
  await ev(`document.getElementById("dlgRun").click(); "ok"`);
  await sleep(600);
  const intakeDlg = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { feed: q("#dlgFeed") ? q("#dlgFeed").textContent.trim().slice(0,100) : "",
             feedOk: q("#dlgFeed") ? q("#dlgFeed").className : "",
             verdict: q("#iqJudge") && q("#iqJudge").querySelector(".ivv") ? q("#iqJudge").querySelector(".ivv").textContent : "" };
  })()`);

  /* ---- 4. 状态趋势 ---- */
  await ev(`switchView("trend"); "ok"`);
  await sleep(500);
  const trend = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { visible: q("#viewTrend").classList.contains("show"),
             svg: !!q(".trendsvg"),
             circles: q(".trendsvg") ? q(".trendsvg").querySelectorAll("circle").length : -1,
             rects: q(".trendsvg") ? q(".trendsvg").querySelectorAll("rect").length : -1,
             zone: q(".tvcurrent") ? q(".tvcurrent").textContent.replace(/\\s+/g," ").slice(0,80) : "" };
  })()`);
  await shot("v6_04_trend.png");

  /* ---- 5. 测试面板 ---- */
  await ev(`switchView("test"); "ok"`);
  await sleep(500);
  const testBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { items: document.querySelectorAll(".testitem").length, hasRun: !!q("#testRun") };
  })()`);
  await ev(`document.getElementById("testRun").click(); "ok"`);
  await sleep(4500);
  const testAfter = await ev(`(() => {
    const q = s => document.querySelector(s);
    const st = q("#testStat");
    return { stat: st ? st.textContent.trim().slice(0,120) : "",
             statClass: st ? st.className : "",
             okCount: document.querySelectorAll(".tstat.ok").length,
             badCount: document.querySelectorAll(".tstat.bad").length };
  })()`);
  await shot("v6_05_test.png");

  /* ---- 6. 主动巡检 ---- */
  await ev(`switchView("patrol"); "ok"`);
  await sleep(500);
  const patrolBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { visible: q("#viewPatrol").classList.contains("show"),
             hasSwitch: !!q("#patrolSwitch"),
             hasDemoBtns: !!q("#patrolLong") && !!q("#patrolHigh"),
             hasStaleBtn: !!q("#patrolStale"),
             subnav: document.querySelectorAll("#viewPatrol .psub button").length };
  })()`);
  // 规则表已拆到「触发条件」页
  await ev(`switchView("patrolRules"); "ok"`);
  await sleep(400);
  patrolBefore.rules = await ev(`document.querySelectorAll("#viewPatrolRules .imptable tbody tr").length`);
  await ev(`switchView("patrol"); "ok"`);
  await sleep(300);
  // 开启巡检 + 触发演示按钮
  await ev(`(() => { const s=document.getElementById("patrolSwitch"); s.checked=true; s.onchange(); return "ok"; })()`);
  await sleep(1200);
  await ev(`document.getElementById("patrolLong").click(); "ok"`);
  await sleep(800);
  await ev(`document.getElementById("patrolHigh").click(); "ok"`);
  await sleep(800);
  // 档案陈旧 → 更新邀请（含跳转按钮）
  await ev(`document.getElementById("patrolStale").click(); "ok"`);
  await sleep(900);
  const staleCheck = await ev(`(() => {
    const q = s => document.querySelector(s);
    const acts = document.querySelectorAll(".proactive .pact button");
    return { actionBtns: acts.length,
             actionFn: acts.length ? acts[acts.length-1].getAttribute("onclick") : "",
             actionLabel: acts.length ? acts[acts.length-1].textContent : "",
             staleMsg: document.querySelectorAll(".proactive").length > 0 &&
                       Array.from(document.querySelectorAll(".proactive .ptitle")).some(e => e.textContent.includes("更新状态")) };
  })()`);
  // 点击跳转按钮，应切到自评页
  await ev(`(() => { const b=document.querySelectorAll(".proactive .pact button"); if(b.length) b[b.length-1].click(); return "ok"; })()`);
  await sleep(700);
  const afterJump = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { intakeVisible: q("#viewIntake") ? q("#viewIntake").classList.contains("show") : false,
             questions: q(".iqlist") ? q(".iqlist").querySelectorAll(".iqcard").length : -1 };
  })()`);
  await shot("v6_06b_stale.png");
  // 日志已拆到「巡检日志」页
  await ev(`switchView("patrolLog"); "ok"`);
  await sleep(400);
  const patrolAfter = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { state: q("#patrolState") ? q("#patrolState").textContent : "",
             tick: q("#patrolTick") ? q("#patrolTick").textContent : "",
             logs: document.querySelectorAll("#viewPatrolLog .plogitem").length,
             delBtns: document.querySelectorAll("#viewPatrolLog .plogdel").length,
             proactiveMsgs: document.querySelectorAll(".proactive").length };
  })()`);
  await shot("v6_06_patrol.png");
  // 巡检验证完毕就关掉：否则它会继续按周期往对话区推消息，
  // 把后面「多轮问答」取到的最后一条消息替换成干预提示。
  await ev(`(() => { const s = document.getElementById("patrolSwitch");
    if(s && s.checked){ s.checked = false; s.onchange(); } return 1; })()`);
  await sleep(200);

  /* ---- 6b. 知识库 ---- */
  await ev(`switchView("kb"); "ok"`);
  await sleep(500);
  const kbBefore = await ev(`(() => {
    const q = s => document.querySelector(s);
    return { visible: q("#viewKb") ? q("#viewKb").classList.contains("show") : false,
             navBtns: document.querySelectorAll("#kbNav button").length,
             secs: document.querySelectorAll("#kbNav .kbsec").length,
             article: q("#kbArticle") ? q("#kbArticle").innerHTML.length : -1,
             hasTable: q("#kbArticle") ? q("#kbArticle").querySelectorAll("table.kbtable").length : -1 };
  })()`);
  // 切到「脑电指标释义」（第 3 篇，索引 2），验证切换生效
  await ev(`(() => {
    const bs = Array.from(document.querySelectorAll("#kbNav button"));
    const t = bs.find(x => x.textContent.indexOf("脑电指标释义") >= 0);
    if (t) t.click();
    return t ? "ok" : "not-found";
  })()`);
  await sleep(300);
  const kbAfter = await ev(`(() => {
    const q = s => document.querySelector(s);
    const art = q("#kbArticle");
    return { activeNav: q("#kbNav button.active") ? q("#kbNav button.active").textContent : "",
             articleLen: art ? art.innerHTML.length : -1,
             switched: art ? art.textContent.includes("脑电指标释义") : false };
  })()`);
  await shot("v6_06c_kb.png");

  /* ---- 7. 回对话页验证双模态 ---- */
  await ev(`switchView("demo"); "ok"`);
  await sleep(300);
  await ev(`(() => { document.getElementById("inp").value="今晚学不动了，但明天要交作业"; document.getElementById("send").click(); return "ok"; })()`);
  await sleep(1800);
  const chat = await ev(`(() => {
    const q = s => document.querySelector(s);
    const last = q("#msgs") && q("#msgs").lastElementChild ? q("#msgs").lastElementChild.textContent.replace(/\\s+/g," ").slice(0,130) : "";
    return { msgs: q("#msgs") ? q("#msgs").children.length : -1, last, flow: q("#flow") ? q("#flow").children.length : -1 };
  })()`);
  await shot("v6_07_chat.png");

  /* ---- 7b. 多轮对话问答（对话编排层）---- */
  await ev(`(() => { selectRecord("SUBJ-01"); return "ok"; })()`);
  await sleep(400);

  const QUESTIONS = [
    ["status",  "我现在状态怎么样"],
    ["fatigue", "我的疲劳度是多少"],
    ["focus",   "我的专注力高不高"],
    ["balance", "脑区均衡度是什么意思"],
    ["band",    "我的频段分布怎么样"],
    ["iq",      "脑力指数是什么意思"],
    ["when",    "我适合几点学习"],
    ["safety",  "你会不会逼我学习"],
    ["privacy", "数据存在哪里"],
    ["offtopic","今天天气怎么样"],
    ["judge",   "学不动了"]
  ];
  const dlg = {};
  for (const [k, q] of QUESTIONS) {
    await ev(`(() => { document.getElementById("inp").value=${JSON.stringify(q)}; document.getElementById("send").click(); return "ok"; })()`);
    await sleep(950);
    dlg[k] = await ev(`(() => {
      const els = document.querySelectorAll("#msgs .msg.bot .bubble");
      const last = els[els.length - 1];
      const vb = last.querySelector(".vbadge");
      return { badge: vb ? vb.textContent.replace(/\\s+/g, " ").slice(0, 34) : "",
               text: last.textContent.replace(/\\s+/g, " ").slice(0, 180),
               tables: last.querySelectorAll("table").length,
               bars: last.querySelectorAll(".dlgbar").length };
    })()`);
  }
  await shot("v6_07b_dialog.png");

  ws.close(); chrome.kill();

  console.log("\n=== 初始 ==="); console.log(JSON.stringify(init, null, 2));
  console.log("\n=== 提示词工程 ==="); console.log(JSON.stringify(prompt, null, 2));
  console.log("\n=== 数据导入（前/后）==="); console.log(JSON.stringify({ impBefore, impAfter }, null, 2));
  console.log("\n=== 状态自评（前/填充后/生成后/对话）==="); console.log(JSON.stringify({ intakeBefore, intakeFilled, intakeAfter, intakeDlg }, null, 2));
  console.log("\n=== 状态趋势 ==="); console.log(JSON.stringify(trend, null, 2));
  console.log("\n=== 测试面板（前/后）==="); console.log(JSON.stringify({ testBefore, testAfter }, null, 2));
  console.log("\n=== 主动巡检（前/后）==="); console.log(JSON.stringify({ patrolBefore, patrolAfter }, null, 2));
  console.log("\n=== 档案陈旧提醒（推送/跳转）==="); console.log(JSON.stringify({ staleCheck, afterJump }, null, 2));
  console.log("\n=== 数据管理：档案池（前/删除后/上传后/恢复后）===");
  console.log(JSON.stringify({ poolBefore, poolAfterDel, upCsv, upJson, upXls, persist, poolRestored }, null, 2));
  console.log("\n=== 原生指标（双轨）===");
  console.log(JSON.stringify(nativeBox, null, 2));
  console.log("\n=== 知识库（前/切换后）==="); console.log(JSON.stringify({ kbBefore, kbAfter }, null, 2));
  console.log("\n=== 对话 ==="); console.log(JSON.stringify(chat, null, 2));
  console.log("\n=== 多轮对话问答 ===");
  console.log(JSON.stringify(dlg, null, 2));
  console.log("\n=== 运行时错误 ==="); console.log(errors.length ? errors : "无");

  const ok = errors.length === 0
    && init.tabs === 5 && init.moreItems === 3 && init.metrics === 4 && init.subjOptions === 8 && init.sysPrompt > 800
    && prompt.visible && prompt.preproc === 7 && prompt.pipeline === 9 && prompt.params === 6
    && prompt.designNotes === 5 && prompt.dnOpenable
    && impBefore.visible && impAfter.feedOk.includes("ok") && impAfter.mapRows >= 4
    && impAfter.verdict.length > 0 && impAfter.flowSteps > 0
    && poolBefore.rows === 8 && poolBefore.subjOpts === poolBefore.rows + 1
    && poolBefore.hasDrop && poolBefore.hasRestore && poolBefore.hasClear
    && poolAfterDel.rows === 7 && poolAfterDel.subjOpts === poolAfterDel.rows + 1
    && upCsv.rows === 9 && upCsv.feed.indexOf("解析出") >= 0
    && upJson.rows === upCsv.rows + 1
    && upXls.msg.indexOf("另存为") >= 0
    && emptyBox.tiles === 0 && emptyBox.dashMetrics >= 4 && emptyBox.text.indexOf("还没有你的数据") >= 0 && nativeBox.exists && nativeBox.tiles === 4 && nativeBox.bands >= 6 && nativeBox.fold === 1
    && persist.legacyGone && persist.cipher && persist.hasCt && parseInt(persist.inMemory) >= 3
    && poolRestored.rows === 7 && poolRestored.stored === "0/0" && poolRestored.cipher
    && kbBefore.visible && kbBefore.navBtns === 7 && kbBefore.secs >= 3
    && kbBefore.article > 300 && kbBefore.hasTable >= 1
    && kbAfter.switched && kbAfter.articleLen > 300
    // 对话编排层：指标问答 / 知识解答 / 建议 / 隐私 / 能力边界 / 判定
    && dlg.status.badge.indexOf("状态报告") >= 0 && dlg.status.tables >= 1 && dlg.status.text.indexOf("疲劳度") >= 0
    && dlg.fatigue.text.indexOf("%") >= 0 && dlg.fatigue.bars >= 1
    && dlg.focus.text.indexOf("专注潜能") >= 0
    && dlg.balance.text.indexOf("越小") >= 0 && dlg.balance.tables >= 1
    && dlg.band.text.indexOf("Beta") >= 0 && dlg.band.tables >= 1
    && dlg.iq.text.indexOf("脑力指数") >= 0
    && dlg.when.text.indexOf("上午") >= 0 && dlg.when.tables >= 1
    && dlg.safety.text.indexOf("熔断") >= 0
    && dlg.privacy.text.indexOf("机器上") >= 0
    && dlg.offtopic.text.indexOf("能力范围") >= 0
    && dlg.judge.badge.indexOf("判定结论") >= 0
    && impBefore.visible && impAfter.feedOk.includes("ok") && impAfter.mapRows >= 4
    && impAfter.verdict.length > 0 && impAfter.flowSteps > 0
    && intakeBefore.visible && intakeBefore.questions === 15 && intakeBefore.radios === intakeBefore.questions * 4
    && intakeBefore.hasRun && intakeBefore.hasDlg
    && intakeFilled.checked === intakeBefore.questions
    && intakeAfter.feedOk.includes("ok") && intakeAfter.mapRows >= 4
    && intakeAfter.verdict.length > 0 && intakeAfter.flowSteps > 0 && intakeAfter.selfTag
    && intakeDlg.feedOk.includes("ok") && intakeDlg.verdict.length > 0
    && trend.visible && trend.svg && trend.circles >= 3 && trend.rects >= 3
    && testBefore.items === 17 && testAfter.okCount === 17 && testAfter.badCount === 0
    && patrolBefore.visible && patrolBefore.hasSwitch && patrolBefore.hasDemoBtns && patrolBefore.hasStaleBtn
    && patrolAfter.state.includes("运行中")
    && patrolAfter.logs >= 3 && patrolAfter.proactiveMsgs >= 3
    && staleCheck.actionBtns >= 1 && staleCheck.actionFn.includes("goIntake")
    && staleCheck.staleMsg
    && afterJump.intakeVisible && afterJump.questions === 15
    && chat.msgs >= 3 && chat.flow > 0;
  console.log("\n=== 断言明细 ===");
  console.log(JSON.stringify({
    init: init.tabs === 5 && init.moreItems === 3 && init.metrics === 4 && init.subjOptions === 8 && init.sysPrompt > 800,
    prompt: prompt.visible && prompt.preproc === 7 && prompt.pipeline === 9 && prompt.params === 6 && prompt.designNotes === 5 && prompt.dnOpenable,
    importFlow: impBefore.visible && impAfter.feedOk.includes("ok") && impAfter.mapRows >= 4 && impAfter.verdict.length > 0 && impAfter.flowSteps > 0,
    pool: poolBefore.rows === 8 && poolBefore.subjOpts === poolBefore.rows + 1 && poolBefore.hasDrop && poolBefore.hasRestore && poolBefore.hasClear && poolAfterDel.rows === 7 && poolAfterDel.subjOpts === poolAfterDel.rows + 1,
    upload: upCsv.rows === 9 && upCsv.feed.indexOf("解析出") >= 0 && upJson.rows === upCsv.rows + 1 && upXls.msg.indexOf("另存为") >= 0,
    native: emptyBox.tiles === 0 && emptyBox.dashMetrics >= 4 && emptyBox.text.indexOf("还没有你的数据") >= 0 && nativeBox.exists && nativeBox.tiles === 4 && nativeBox.bands >= 6 && nativeBox.fold === 1,
    persist: persist.hasKey && persist.added >= 3 && persist.removed === 1 && poolRestored.rows === 7 && poolRestored.stored === "0/0" && poolRestored.cipher,
    intake: intakeBefore.visible && intakeBefore.questions === 15 && intakeBefore.radios === intakeBefore.questions * 4 && intakeBefore.hasRun && intakeBefore.hasDlg && intakeFilled.checked === intakeBefore.questions && intakeAfter.feedOk.includes("ok") && intakeAfter.mapRows >= 4 && intakeAfter.verdict.length > 0 && intakeAfter.flowSteps > 0 && intakeAfter.selfTag && intakeDlg.feedOk.includes("ok") && intakeDlg.verdict.length > 0,
    trend: trend.visible && trend.svg && trend.circles >= 3 && trend.rects >= 3,
    test: testBefore.items === 17 && testAfter.okCount === 17 && testAfter.badCount === 0,
    patrol: patrolBefore.visible && patrolBefore.hasSwitch && patrolBefore.hasDemoBtns && patrolBefore.hasStaleBtn && patrolAfter.state.includes("运行中") && patrolAfter.logs >= 3 && patrolAfter.proactiveMsgs >= 3,
    stale: staleCheck.actionBtns >= 1 && staleCheck.actionFn.includes("goIntake") && staleCheck.staleMsg && afterJump.intakeVisible && afterJump.questions === 15,
    kb: kbBefore.visible && kbBefore.navBtns === 7 && kbBefore.secs >= 3 && kbBefore.article > 300 && kbBefore.hasTable >= 1 && kbAfter.switched && kbAfter.articleLen > 300,
    dlgStatus: dlg.status.badge.indexOf("状态报告") >= 0 && dlg.status.tables >= 1 && dlg.status.text.indexOf("疲劳度") >= 0,
    dlgOthers: dlg.fatigue.text.indexOf("疲劳度") >= 0 && dlg.focus.text.indexOf("专注潜能") >= 0 && dlg.balance.text.indexOf("越小") >= 0 && dlg.band.text.indexOf("Beta") >= 0 && dlg.iq.text.indexOf("脑力指数") >= 0 && dlg.when.text.indexOf("上午") >= 0 && dlg.safety.text.indexOf("熔断") >= 0 && dlg.privacy.text.indexOf("机器上") >= 0 && dlg.offtopic.text.indexOf("能力范围") >= 0 && dlg.judge.badge.indexOf("判定结论") >= 0,
    chat: chat.msgs >= 3 && chat.flow > 0
  }, null, 1));
  console.log("\n>>> " + (ok ? "八视图 + 知识库 + 设计决策说明 浏览器端全部通过" : "存在未通过项"));
})();
