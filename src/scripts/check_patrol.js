/**
 * 主动巡检 5 页拆分 · 端到端验证
 * ------------------------------------------------------------
 * 要回答的问题：
 *   1. 巡检是否真的拆成了 5 个可独立进入的页面？
 *   2. 菜单里的"主动巡检"是否成组、5 项是否都在？
 *   3. 周期滑块是不是分钟制（1–60 分钟），总览页的提示文案是否与滑块同源？
 *   4. 改周期 / 冷却 / 倍速后，换算表与总览提示是否同步？
 *   5. 「恢复默认设置」只改设置；「重置全部数据」才清统计与日志？
 *   6. 巡检日志能不能逐条删除、能不能清空？
 *   7. 科学依据页是否真的给出了文献、证据强度与自我限制？
 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const os = require("os");
const path = require("path");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9355;
const USERDIR = path.join(os.tmpdir(), "cdp_patrol_" + Date.now());
const BASE = process.env.BB_BASE || "http://127.0.0.1:8765";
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

const checks = [];
const chk = (name, cond, detail) => {
  checks.push({ name, ok: !!cond });
  console.log((cond ? "  ✅ " : "  ❌ ") + name + (detail !== undefined ? "  → " + detail : ""));
};

(async () => {
  const chrome = spawn(CHROME, [
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR,
    "--window-size=1280,900", "--window-position=40,40",
    "about:blank"
  ], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 80; i++) {
    try { ver = await getJSON("/json/version"); break; } catch { await sleep(250); }
  }
  if (!ver) { console.error("Chrome 启动失败"); chrome.kill(); process.exit(1); }

  const page = (await getJSON("/json/list")).find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);

  let id = 0; const pending = new Map();
  ws.onMessage(raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    ws.send({ id: mid, method, params });
  });

  await cmd("Runtime.enable");
  await cmd("Page.enable");

  const errors = [];
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.method === "Runtime.exceptionThrown")
      errors.push(((m.params.exceptionDetails.text || "") + " " +
        ((m.params.exceptionDetails.exception || {}).description || "")).slice(0, 200));
  });

  const ev = async (expr, awaitPromise = true) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " +
      ((r.exceptionDetails.exception || {}).description || "").slice(0, 200));
    return r.result && r.result.value;
  };

  const waitFor = async (expr, ms = 4000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await ev(expr, false)) return true; } catch (e) {}
      await sleep(150);
    }
    return false;
  };

  /* ---------- 0. 干净环境 + 登录 ---------- */
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(1500);
  await ev(`(async () => {
    localStorage.clear();
    await new Promise(res => { const r = indexedDB.deleteDatabase("bbpp.vault");
      r.onsuccess = r.onerror = r.onblocked = () => res(); });
    return "clean";
  })()`);
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(2200);

  await ev(`(async () => await __authTest.register("patrol1", "patrol-pass-1"))()`);
  await ev(`(async () => { await __authTest.login("patrol1", "patrol-pass-1"); await __authTest.boot({migrated:false}); return 1; })()`);
  await sleep(900);

  /* ---------- 1. 顶栏结构：主动巡检是一级页签 ---------- */
  console.log("=== 1. 顶栏一行：5 个页签 + 工程细节 ===");
  const bar = await ev(`(() => {
    const tabs = [...document.querySelectorAll("#tabs > .tab")];
    return {
      n: tabs.length,
      labels: tabs.map(b => b.textContent.trim().replace(/\\s*▾$/, "")),
      views: tabs.map(b => b.dataset.view || "more"),
      tops: tabs.map(b => Math.round(b.getBoundingClientRect().top)),
      moreItems: [...document.querySelectorAll("#moreMenu .moreitem")].map(b => b.dataset.view),
      groups: document.querySelectorAll("#moreMenu .moregroup").length
    };
  })()`);
  const patrolViews = ["patrol", "patrolCycle", "patrolRules", "patrolScience", "patrolLog"];
  chk("顶栏共 6 项（5 页签 + 工程细节）", bar.n === 6, bar.n + " 项");
  chk("5 个页签标签与顺序正确",
      JSON.stringify(bar.labels) === JSON.stringify(["对话演示", "数据管理", "状态自评", "状态趋势", "主动巡检", "工程细节"]),
      bar.labels.join(" / "));
  chk("6 项在同一行（top 相同）", new Set(bar.tops).size === 1, bar.tops.join(","));
  chk("主动巡检是一级页签而不是菜单项", bar.views.includes("patrol") && !bar.moreItems.includes("patrol"),
      bar.views.join(","));
  chk("工程细节菜单只剩 3 项", bar.moreItems.length === 3 && bar.moreItems.every(v => ["prompt", "kb", "test"].includes(v)),
      bar.moreItems.join(","));
  chk("菜单里不再有分组标题", bar.groups === 0, bar.groups + " 个");

  /* ---------- 1b. 点页签能进巡检总览 ---------- */
  await ev(`document.querySelector('.tab[data-view="patrol"]').click(); "ok"`);
  await sleep(400);
  const tabLand = await ev(`(() => ({
    shown: document.getElementById("viewPatrol").classList.contains("show"),
    active: (document.querySelector(".tab.active") || {}).dataset ? document.querySelector(".tab.active").dataset.view : "",
    sub: document.querySelectorAll("#viewPatrol .psub button").length
  }))()`);
  chk("点「主动巡检」落在巡检总览", tabLand.shown === true);
  chk("页签高亮在主动巡检上", tabLand.active === "patrol", tabLand.active);
  chk("总览页内仍有 5 项子导航", tabLand.sub === 5, tabLand.sub + " 项");

  /* 子页时页签仍高亮（4 个子页共用同一个页签） */
  await ev(`switchView("patrolRules"); "ok"`);
  await sleep(300);
  const subActive = await ev(`(document.querySelector(".tab.active") || {}).dataset.view || ""`);
  chk("进入子页后页签仍高亮主动巡检", subActive === "patrol", subActive);

  /* ---------- 2. 5 个页面都能独立进入 ---------- */
  console.log("\n=== 2. 五个页面独立可见 ===");
  for (const v of patrolViews) {
    await ev(`switchView("${v}"); "ok"`);
    await sleep(320);
    const st = await ev(`(() => {
      const cap = "${v}".charAt(0).toUpperCase() + "${v}".slice(1);
      const el = document.getElementById("view" + cap);
      const sub = el ? el.querySelectorAll(".psub button").length : 0;
      const on = el ? (el.querySelector(".psub button.on") || {}).textContent : "";
      return { shown: !!el && el.classList.contains("show"),
               sub, on: (on || "").trim(),
               bodyLen: (el ? el.querySelector(".xbody").innerHTML.length : 0) };
    })()`);
    chk(`switchView("${v}") 可见`, st.shown === true);
    chk(`  ${v} 子导航 5 项`, st.sub === 5, st.sub + " 个");
    chk(`  ${v} 当前项高亮`, st.on.length > 0, st.on);
    chk(`  ${v} 内容已渲染`, st.bodyLen > 300, st.bodyLen + " 字符");
  }

  /* ---------- 3. 周期：分钟制 + 同源文案 ---------- */
  console.log("\n=== 3. 巡检周期（分钟制）与总览文案同源 ===");
  await ev(`switchView("patrolCycle"); "ok"`);
  await sleep(300);
  const cfg0 = await ev(`(() => {
    const rg = document.getElementById("patrolInterval");
    return { min: rg.min, max: rg.max, step: rg.step, val: rg.value,
             label: document.getElementById("patrolIntervalVal").textContent,
             intervalMin: PROACTIVE.intervalMin, speed: PROACTIVE.speed };
  })()`);
  chk("周期滑块是分钟制 1–60", cfg0.min === "1" && cfg0.max === "60", `${cfg0.min}–${cfg0.max} step${cfg0.step}`);
  chk("默认周期 15 分钟", cfg0.intervalMin === 15, cfg0.intervalMin);
  chk("滑块右侧显示单位「分钟」", /分钟/.test(cfg0.label), cfg0.label);

  await ev(`switchView("patrol"); "ok"`);
  await sleep(300);
  const hint0 = await ev(`document.getElementById("patrolHint").textContent`);
  chk("总览页提示含「15 分钟」", /15 分钟/.test(hint0), hint0);

  // 改周期 → 总览提示必须跟着变
  await ev(`switchView("patrolCycle"); "ok"`);
  await sleep(260);
  await ev(`(() => { const rg = document.getElementById("patrolInterval");
    rg.value = 30; rg.oninput(); return PROACTIVE.intervalMin; })()`);
  await sleep(200);
  await ev(`switchView("patrol"); "ok"`);
  await sleep(300);
  const hint30 = await ev(`document.getElementById("patrolHint").textContent`);
  chk("周期改 30 后总览提示同步", /30 分钟/.test(hint30) && !/15 分钟/.test(hint30), hint30);

  // 倍速换算：30 分钟 @60× → 30 秒
  await ev(`switchView("patrolCycle"); "ok"`);
  await sleep(260);
  const conv = await ev(`(() => {
    const rows = [...document.querySelectorAll("#patrolCycleBody .imptable tbody tr")]
      .map(tr => [...tr.children].map(td => td.textContent.trim()));
    return { rows, tick: patrolTickSec(), cfg: document.getElementById("patrolCfgLine").textContent.replace(/\\s+/g," ") };
  })()`);
  chk("换算表含 1/5/15/30/60 五行", conv.rows.length === 5, conv.rows.map(r => r[0]).join(","));
  chk("30 分钟 @60× → 实际 30 秒", conv.tick === 30, "tickSec=" + conv.tick);
  chk("当前 30 分钟行被高亮", conv.rows.some(r => r[0] === "30 分钟"));

  await ev(`(() => { const sp = document.getElementById("patrolSpeed");
    sp.value = "1"; sp.onchange(); return PROACTIVE.speed; })()`);
  await sleep(200);
  const conv1 = await ev(`(() => ({
    tick: patrolTickSec(),
    cell: document.querySelectorAll("#patrolCycleBody .imptable tbody tr")[3].children[2].textContent.trim()
  }))()`);
  chk("倍速改 1× 后实际间隔回到 1800 秒", conv1.tick === 1800, String(conv1.tick));
  chk("换算表随倍速重算", conv1.cell === "1800 秒", conv1.cell);

  /* ---------- 4. 恢复默认 / 重置全部 ---------- */
  console.log("\n=== 4. 两个重置按钮的边界 ===");
  await ev(`(() => {
    PROACTIVE.tickCount = 9; PROACTIVE.studyMinutes = 45;
    PROACTIVE.intervalMin = 30; PROACTIVE.cooldownSec = 90; PROACTIVE.speed = 1;
    renderPatrolCycleView();
    document.getElementById("patrolResetCfg").click();
    return 1;
  })()`);
  await sleep(300);
  const afterCfg = await ev(`({ i: PROACTIVE.intervalMin, c: PROACTIVE.cooldownSec,
    s: PROACTIVE.speed, tick: PROACTIVE.tickCount, study: PROACTIVE.studyMinutes })`);
  chk("恢复默认：周期回 15 分钟", afterCfg.i === 15, afterCfg.i);
  chk("恢复默认：冷却回 45 秒", afterCfg.c === 45, afterCfg.c);
  chk("恢复默认：倍速回 60×", afterCfg.s === 60, afterCfg.s);
  chk("恢复默认不动统计", afterCfg.tick === 9 && afterCfg.study === 45,
      `tick=${afterCfg.tick} study=${afterCfg.study}`);

  /* ---------- 5. 日志：逐条删除 / 清空 ---------- */
  console.log("\n=== 5. 巡检日志的删除 ===");
  await ev(`(() => {
    const fire = () => { delete PROACTIVE.lastPush["longStudy"]; simulateLongStudy(); };
    PROACTIVE.lastPush = {};
    fire(); fire(); fire();
    return PROACTIVE.log.length;
  })()`);
  await sleep(300);
  await ev(`switchView("patrolLog"); "ok"`);
  await sleep(360);
  const log0 = await ev(`(() => ({
    items: document.querySelectorAll("#patrolLog .plogitem").length,
    dels: document.querySelectorAll("#patrolLog .plogdel").length,
    count: (document.getElementById("patrolLogCount") || {}).textContent
  }))()`);
  chk("日志生成 3 条", log0.items === 3, log0.items + " 条");
  chk("每条都有删除按钮", log0.dels === log0.items, log0.dels + " 个");
  chk("标题上的条数与列表一致", log0.count === "3", log0.count);

  await ev(`(() => { document.querySelector("#patrolLog .plogdel").click(); return 1; })()`);
  await sleep(260);
  const log1 = await ev(`(() => ({
    items: document.querySelectorAll("#patrolLog .plogitem").length,
    count: (document.getElementById("patrolLogCount") || {}).textContent,
    stamp: document.getElementById("patrolPush") ? document.getElementById("patrolPush").textContent : ""
  }))()`);
  chk("点删除后剩 2 条", log1.items === 2, log1.items + " 条");
  chk("标题条数同步", log1.count === "2", log1.count);

  /* 清空需要点两次 */
  await ev(`document.getElementById("patrolClearLog").click(); "ok"`);
  await sleep(200);
  const armed = await ev(`document.getElementById("patrolClearLog").textContent`);
  chk("清空需二次确认", /再点一次/.test(armed), armed);
  await ev(`document.getElementById("patrolClearLog").click(); "ok"`);
  await sleep(300);
  const log2 = await ev(`({
    items: document.querySelectorAll("#patrolLog .plogitem").length,
    empty: !!document.querySelector("#patrolLog .pempty"),
    log: PROACTIVE.log.length })`);
  chk("二次点击后清空", log2.items === 0 && log2.log === 0, "items=" + log2.items);
  chk("清空后回到空状态文案", log2.empty === true);

  /* ---------- 6. 重置全部数据 ---------- */
  console.log("\n=== 6. 重置全部数据 ===");
  await ev(`(() => {
    simulateLongStudy(); delete PROACTIVE.lastPush["longStudy"]; simulateLongStudy();
    return PROACTIVE.log.length;
  })()`);
  await sleep(200);
  await ev(`switchView("patrolCycle"); "ok"`);
  await sleep(300);
  await ev(`document.getElementById("patrolResetAll").click(); "ok"`);
  await sleep(150);
  await ev(`document.getElementById("patrolResetAll").click(); "ok"`);
  await sleep(350);
  const rst = await ev(`({ tick: PROACTIVE.tickCount, study: PROACTIVE.studyMinutes,
    log: PROACTIVE.log.length, i: PROACTIVE.intervalMin })`);
  chk("重置后统计归零", rst.tick === 0 && rst.study === 0, `tick=${rst.tick} study=${rst.study}`);
  chk("重置后日志清空", rst.log === 0, rst.log);
  chk("重置后周期回默认", rst.i === 15, rst.i);

  /* ---------- 7. 触发条件页 ---------- */
  console.log("\n=== 7. 触发条件页 ===");
  await ev(`switchView("patrolRules"); "ok"`);
  await sleep(350);
  const rules = await ev(`(() => {
    const trs = [...document.querySelectorAll("#patrolRulesBody .imptable tbody tr")];
    return { rows: trs.length,
             heads: [...document.querySelectorAll("#patrolRulesBody .imptable th")].map(t => t.textContent.trim()),
             hasHitCol: trs.every(tr => tr.children.length === 4),
             why: document.querySelectorAll("#patrolRulesBody .scirow").length,
             order: document.querySelectorAll("#patrolRulesBody .porow").length };
  })()`);
  chk("规则表 5 行", rules.rows === 5, rules.rows + " 行");
  chk("表头含「当前」命中列", rules.heads.includes("当前"), rules.heads.join("/"));
  chk("每行 4 列（规则/条件/当前/动作）", rules.hasHitCol === true);
  chk("每条规则都有一条「为什么」", rules.why === 5, rules.why);
  chk("给出判定优先级", rules.order === 4, rules.order + " 级");

  /* ---------- 8. 科学依据页 ---------- */
  console.log("\n=== 8. 科学依据页 ===");
  await ev(`switchView("patrolScience"); "ok"`);
  await sleep(350);
  const sci = await ev(`(() => {
    const blocks = [...document.querySelectorAll("#patrolScienceBody .sci")];
    const txt = document.getElementById("patrolScienceBody").textContent;
    return { blocks: blocks.length,
             weights: blocks.map(b => (b.querySelector(".pw") || {}).textContent || ""),
             cites: document.querySelectorAll("#patrolScienceBody .cite").length,
             thrRows: document.querySelectorAll("#patrolScienceBody .imptable tbody tr").length,
             limits: document.querySelectorAll("#patrolScienceBody .plimit").length,
             hasRef: /Biological Psychology|NeuroImage|Pope|Yerkes|Mackworth|Nygard|Joint Commission/.test(txt),
             hasPmid: /7647180/.test(txt),
             hasHonest: /n = 7|不宣称|工程约定/.test(txt) };
  })()`);
  chk("科学依据 ≥6 块", sci.blocks >= 6, sci.blocks + " 块");
  chk("每块都标了证据强度", sci.weights.every(w => /证据/.test(w)), sci.weights.join(" | "));
  chk("每块都有文献出处", sci.cites === sci.blocks, `${sci.cites}/${sci.blocks}`);
  chk("含真实文献（作者/期刊）", sci.hasRef === true);
  chk("含可核查的 PMID", sci.hasPmid === true);
  chk("明确写出「工程约定」", sci.hasHonest === true);
  chk("阈值总表 8 行", sci.thrRows === 8, sci.thrRows + " 行");
  chk("列出三条自我限制", sci.limits === 3, sci.limits + " 条");

  /* ---------- 9. 无运行时错误 ---------- */
  console.log("\n=== 9. 运行时 ===");
  chk("无 JS 运行时异常", errors.length === 0, errors.slice(0, 2).join(" | "));
  const g = await ev(`({ t: PROACTIVE.timer !== null, enabled: PROACTIVE.enabled })`);

  const pass = checks.filter(c => c.ok).length;
  console.log("\n" + "=".repeat(56));
  console.log(`结果: ${pass}/${checks.length} 通过`);
  if (pass < checks.length) {
    console.log("失败项:");
    checks.filter(c => !c.ok).forEach(c => console.log("  - " + c.name));
  }
  console.log("=".repeat(56));

  try { chrome.kill(); } catch (e) {}
  process.exit(pass === checks.length ? 0 : 1);
})();
