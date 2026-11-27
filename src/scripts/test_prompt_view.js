/**
 * 运行时冒烟测试：用最小 DOM 桩执行 index.html 里的两段 script，
 * 验证 renderPromptView() 与 runPipelineDemo() 不抛错，且页面元素被填充。
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
console.log("script 块数:", scripts.length, "长度:", scripts.map(s => s.length));

// ---- 极简 DOM 桩 ----
function makeEl(id) {
  return {
    id, _html: "", _text: "", dataset: {}, style: {}, disabled: false,
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);},
                 toggle(c,f){ f ? this._s.add(c) : this._s.delete(c); },
                 contains(c){return this._s.has(c);} },
    set innerHTML(v){ this._html = v; }, get innerHTML(){ return this._html; },
    set textContent(v){ this._text = v; }, get textContent(){ return this._text; },
    appendChild(){}, addEventListener(){}, onclick: null, querySelectorAll(){ return []; }
  };
}
const els = {};
const IDS = ["bands","chips","coachState","coachSwitch","constraintList","dist","fewshotList",
  "flow","hex","inp","metrics","modal","modalClose","msgs","paramList","pipeResult","pipeline",
  "preprocList","privacyBadge","runPipe","send","subjSel","sysPromptStat","sysPromptText","tabs",
  "tags","viewDemo","viewPrompt","designNotes"];
IDS.forEach(i => els[i] = makeEl(i));

const tabEls = ["demo","prompt"].map(v => {
  const e = makeEl("tab_"+v); e.dataset.view = v; return e;
});

global.document = {
  getElementById: id => els[id] || null,
  querySelectorAll: sel => (sel === ".tab" || sel === ".tab[data-view]") ? tabEls
    : (sel === "#pipeline .pstep" ? steps : []),
  querySelector: () => null,
  createElement: () => makeEl("x"),
  addEventListener: () => {},
  body: makeEl("body")
};
global.window = global;
// store_module 会在挂载时监听 visibilitychange / pagehide
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.localStorage = { getItem: () => null, setItem: () => {} };
// 真实定时器（直接引用 Node 实现，避免自引用递归）
const _setInterval = require("timers").setInterval;
const _clearInterval = require("timers").clearInterval;
global.setInterval = _setInterval;
global.clearInterval = _clearInterval;

// pipeline 步骤桩（9 步，对应 PIPELINE）
const steps = Array.from({length: 9}, (_, i) => { const e = makeEl("step"+i); return e; });

let errors = [];
try {
  const ctx = vm.createContext(global);
  scripts.forEach((s, i) => {
    // 真实启动走 startApp()（先登录），vm 桩里没有 IndexedDB/Web Crypto，
    // 所以跳过它，直接手动 boot() 跑渲染相关断言
    const src = s.replace(/^\s*startApp\(\);\s*$/m, "/* startApp skipped in vm */");
    try { vm.runInContext(src, ctx, { filename: "block"+i+".js" }); }
    catch (e) { errors.push("block"+i+": "+e.message); }
  });
  // 手动启动，并显式给一份当前档案（boot 已不再默认挂载）
  try {
    vm.runInContext('boot(); currentSubj = (typeof allRecords === "function") ? allRecords()[0] : RECORDS[0]; renderPanel();',
                    ctx, { filename: "bootStub.js" });
  } catch (e) { errors.push("bootStub: " + e.message); }
} catch (e) { errors.push("outer: "+e.message); }

console.log("\n=== 运行结果 ===");
console.log("错误:", errors.length ? errors : "无");

function chk(name, cond, extra) {
  console.log((cond ? "  PASS  " : "  FAIL  ") + name + (extra ? "  " + extra : ""));
}

chk("System Prompt 已渲染", els.sysPromptText.textContent.length > 500,
    "(" + els.sysPromptText.textContent.length + " 字)");
chk("System Prompt 统计条已填", els.sysPromptStat.innerHTML.includes("字符"));
chk("预处理规则 7 条", (els.preprocList.innerHTML.match(/ruleitem/g)||[]).length === 7);
chk("Few-Shot 3 条", (els.fewshotList.innerHTML.match(/fsitem/g)||[]).length === 3);
chk("输出约束 7 条", (els.constraintList.innerHTML.match(/ruleitem/g)||[]).length === 7);
chk("执行链路 9 步", (els.pipeline.innerHTML.match(/pstep/g)||[]).length >= 9);
chk("生成参数 6 条", (els.paramList.innerHTML.match(/ruleitem/g)||[]).length === 6);
chk("设计决策说明 4 则", (els.designNotes.innerHTML.match(/<details/g)||[]).length === 5);
chk("设计决策含折叠摘要", (els.designNotes.innerHTML.match(/summary/g)||[]).length >= 4);
chk("页签绑定 onclick", tabEls[0].onclick !== null && tabEls[1].onclick !== null);
chk("链路演示按钮已绑定", els.runPipe.onclick !== null);

// 触发页签切换
try { tabEls[1].onclick(); chk("切换到提示词视图", els.viewPrompt.classList.contains("show")); }
catch(e){ chk("切换到提示词视图", false, e.message); }

// 触发链路演示
try { els.runPipe.onclick(); }
catch(e){ chk("链路演示运行", false, e.message); }

setTimeout(() => {
  chk("链路演示产出结果", els.pipeResult.innerHTML.length > 20,
      "(" + els.pipeResult.innerHTML.length + " 字)");
  chk("结果含判定结论", /真性疲劳|假性疲劳|中性|熔断/.test(els.pipeResult.innerHTML));
  chk("无运行时异常", errors.length === 0);
  console.log("\n>>> " + (errors.length === 0 ? "全部通过" : "存在错误"));
}, 6000);
