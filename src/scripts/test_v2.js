// 引擎行为验证 v2：直接执行 engine.js 的纯逻辑部分
const fs = require('fs');
const src = fs.readFileSync('C:\\Users\\i\\WorkBuddy\\2026-10-29-13-52-34\\scripts\\engine.js', 'utf8');

// 造一个最小 DOM 桩，让引擎能加载
const noop = () => {};
const el = () => ({ innerHTML:"", textContent:"", checked:true, value:"", appendChild:noop, addEventListener:noop, onclick:null, onchange:null, classList:{add:noop,remove:noop,toggle:noop,contains:()=>false}, scrollTop:0, scrollHeight:0, dataset:{} });
const store = {};
global.document = {
  getElementById: id => store[id] || (store[id] = el()),
  querySelectorAll: () => [],
  createElement: el
};
global.window = {};

// 加载数据
const html = fs.readFileSync('C:\\Users\\i\\WorkBuddy\\2026-10-29-13-52-34\\index.html','utf8');
const dm = html.match(/const COHORT_PAYLOAD = (\{[\s\S]*?\});/);
const RECORDS = JSON.parse(dm[1]).档案;

// 执行 engine（去掉 boot() 调用以避免 DOM 依赖）
const body = src.replace(/^boot\(\);?\s*$/m, '').replace(/boot\(\);\s*$/,'');
const fn = new Function('RECORDS','currentSubj','coachEnabled','module', body + `
  module.exports = { scoreIntent, judge, STATE, compose, POOL, buildReply };
`);

const mod = { exports:{} };
fn(RECORDS, RECORDS[0], true, mod);
const { scoreIntent, judge, STATE, compose } = mod.exports;

console.log("=== 1. 意图识别修复验证（关键 bug）===");
const cases = [
  ["今天天气怎么样", "闲聊", "旧版误判为计划咨询"],
  ["今晚学不动了，但明天要交作业", "疲劳表达", ""],
  ["我好累啊，真的撑不住了", "疲劳表达", ""],
  ["帮我排一下明天的学习计划", "计划咨询", ""],
  ["最近压力好大，有点焦虑", "情绪表达", ""],
  ["看看我现在的状态", "状态查询", ""],
  ["我并不觉得累", "一般询问", "否定词应降权"],
];
let p1 = 0;
cases.forEach(([txt, exp, note]) => {
  const r = scoreIntent(txt);
  const ok = r.intent === exp;
  if(ok) p1++;
  console.log(`  ${ok?'PASS':'FAIL'}  "${txt}" -> ${r.intent} (期望 ${exp}) ${note?'// '+note:''}`);
});

console.log("\n=== 2. 判定规则验证 ===");
const mk = (ftl, fol) => ({
  档案编号:"T-01", 采集日期:"2026-09-12", 采集时段:"上午",
  语义标签:{疲劳等级:ftl, 专注等级:fol, 神经特质:"Beta主导型", 压力等级:"中"},
  厂商指标:{疲劳度:35,专注潜能:80,放松指数:60,压力指数:40,Alpha能量:18,Beta能量:27,Theta能量:12,Delta能量:8}
});
const jcases = [
  ["假性疲劳", mk("低","高"), true, "疲劳表达"],
  ["假性疲劳", mk("中","高"), true, "疲劳表达"],
  ["真性疲劳", mk("高","中"), true, "疲劳表达"],
  ["中性", mk("中","中"), true, "情绪表达"],
  ["闲聊", mk("低","高"), true, "闲聊"],
  ["状态报告", mk("低","高"), true, "状态查询"],
  ["计划建议", mk("低","高"), true, "计划咨询"],
];
let p2 = 0;
jcases.forEach(([exp, rec, on, intent]) => {
  STATE.consecutiveFatigue = 0;
  const r = judge(intent, rec, on);
  const ok = r.verdict === exp;
  if(ok) p2++;
  console.log(`  ${ok?'PASS':'FAIL'}  ${exp.padEnd(10)} -> ${r.verdict}`);
});

console.log("\n=== 3. 安全约束穷举（关键性质）===");
let safe = true;
["低","中","高"].forEach(ftl => [true,false].forEach(on => [0,1,3,5].forEach(c => {
  const rec = mk(ftl, "高");
  STATE.consecutiveFatigue = c;
  const v = judge("疲劳表达", rec, on).verdict;
  if(ftl === "高" && v === "假性疲劳"){ safe=false; console.log("  FAIL 高危疲劳触发督促"); }
})));
console.log(`  ${safe?'PASS':'FAIL'}  高危疲劳永不督促（${3*2*4} 组合）`);

console.log("\n=== 4. 熔断与用户主权 ===");
STATE.consecutiveFatigue = 3;
console.log(`  ${judge("疲劳表达", mk("低","高"), true).verdict === "假性疲劳_熔断" ? 'PASS':'FAIL'}  连续3次 -> 熔断`);
STATE.consecutiveFatigue = 0;
console.log(`  ${judge("疲劳表达", mk("低","高"), false).verdict === "假性疲劳_用户关闭" ? 'PASS':'FAIL'}  用户关闭 -> 不督促`);

console.log("\n=== 5. 动态回复多样性 ===");
STATE.consecutiveFatigue = 0;
const seen = new Set();
["今天好累","我好累啊","学不动了","真的撑不住","乏了"].forEach(t => {
  const f = compose("假性疲劳", RECORDS[0], t, "fragment");
  seen.add(f.open + f.close);
});
console.log(`  ${seen.size >= 3 ? 'PASS':'FAIL'}  5 次请求产生 ${seen.size} 种不同回复（要求≥3）`);

console.log("\n=== 6. 上下文承接 ===");
console.log(`  ${typeof STATE.pendingOffer !== 'undefined' && typeof STATE.history !== 'undefined' ? 'PASS':'FAIL'}  状态对象含 pendingOffer / history`);

console.log("\n=== 汇总 ===");
const all = p1===cases.length && p2===jcases.length && safe && seen.size>=3;
console.log(`意图识别 ${p1}/${cases.length} | 判定规则 ${p2}/${jcases.length} | 安全约束 ${safe?'OK':'NG'} | 回复多样性 ${seen.size}种`);
console.log(all ? ">>> 全部通过" : ">>> 存在失败项");
