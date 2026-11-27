// 状态自评通道验证：证明「无数据用户」与「有数据用户」走完全同一条链路
const fs = require('fs');
const DIR = 'C:\\Users\\i\\WorkBuddy\\2026-10-29-13-52-34\\scripts\\';
const engine = fs.readFileSync(DIR + 'engine.js', 'utf8');
const importMod = fs.readFileSync(DIR + 'import_module.js', 'utf8');
const intakeMod = fs.readFileSync(DIR + 'intake_module.js', 'utf8');
const patrolMod = fs.readFileSync(DIR + 'patrol_module.js', 'utf8');

// ---- 最小 DOM 桩 ----
const noop = () => {};
const el = () => ({ innerHTML:"", textContent:"", checked:false, value:"", appendChild:noop,
  addEventListener:noop, onclick:null, onchange:null, style:{},
  classList:{add:noop,remove:noop,toggle:noop,contains:()=>false}, scrollTop:0, scrollHeight:0, dataset:{} });
const store = {};
global.document = {
  getElementById: id => store[id] || (store[id] = el()),
  querySelectorAll: () => [],
  querySelector: () => null,
  createElement: el
};
global.window = {};
global.setTimeout = setTimeout;

const html = fs.readFileSync('C:\\Users\\i\\WorkBuddy\\2026-10-29-13-52-34\\index.html','utf8');
const RECORDS = JSON.parse(html.match(/const COHORT_PAYLOAD = (\{[\s\S]*?\});/)[1]).档案;

// 拼接：engine + import + intake（后两者依赖前者的 toLevel/THRESHOLDS/judge）
function strip(s){ return s.replace(/^boot\(\);?\s*$/m, '').replace(/boot\(\);\s*$/,''); }
const body = strip(engine) + "\n" + strip(importMod) + "\n" + strip(intakeMod) + "\n" + strip(patrolMod);

const fn = new Function('RECORDS','currentSubj','coachEnabled','module', body + `
  module.exports = { scoreIntent, judge, STATE, toLevel, THRESHOLDS,
    makeProvisionalRecord, makeSelfRecord, scoreIntake, probeIntake, INTAKE_QUESTIONS,
    daysSince, freshnessOf, STALE_DAYS, PATROL_RULES, PROACTIVE, patrolOnce };
`);
const mod = { exports:{} };
fn(RECORDS, RECORDS[0], true, mod);
const M = mod.exports;
const { scoreIntent, judge, STATE, makeProvisionalRecord, makeSelfRecord, scoreIntake, probeIntake, INTAKE_QUESTIONS,
        daysSince, freshnessOf, STALE_DAYS, PATROL_RULES } = M;

let pass = 0, total = 0;
const t = (name, cond, extra) => { total++; if(cond) pass++; console.log(`  ${cond?'PASS':'FAIL'}  ${name}${extra?'  // '+extra:''}`); };

console.log("=== 1. 问卷打分：三维度产出合理 ===");
// 「累但专注」：疲劳中高、专注高、压力中 —— 期望落入假性疲劳区
const tiredButFocused = { q1:2, q2:2, q3:1, q4:0, q5:1, q6:1, q7:1, q8:2 };
const s1 = scoreIntake(tiredButFocused);
console.log(`     疲劳=${s1.metrics.疲劳度}% 专注=${s1.metrics.专注潜能}% 压力=${s1.metrics.压力指数}% 特质=${s1.trait}`);
t("三维度均在 0~100", [s1.metrics.疲劳度,s1.metrics.专注潜能,s1.metrics.压力指数].every(v=>v>=0&&v<=100));
t("专注高（≥75）", s1.metrics.专注潜能 >= 75);
t("疲劳未达高位（<65）", s1.metrics.疲劳度 < 65);

// 「彻底耗竭」：全部选最差
const exhausted = Object.fromEntries(INTAKE_QUESTIONS.map(q => {
  // 疲劳题选最差(下标3)，专注题选最差(下标3)，压力题选最差(下标3)
  return [q.id, 3];
}));
const s2 = scoreIntake(exhausted);
console.log(`     疲劳=${s2.metrics.疲劳度}% 专注=${s2.metrics.专注潜能}% 压力=${s2.metrics.压力指数}%`);
t("耗竭型：疲劳等级=高", makeSelfRecord(s2.metrics, s2.trait, "questionnaire").语义标签.疲劳等级 === "高");

console.log("\n=== 2. 档案同构：自评档案与导入档案字段一致 ===");
const imp = makeProvisionalRecord({ 疲劳度:22, 专注潜能:91, 压力指数:28 });
const sf  = makeSelfRecord(s1.metrics, s1.trait, "questionnaire");
const setImp = new Set(Object.keys(imp));
const setSf  = new Set(Object.keys(sf));
// 关键性质：导入档案的每个字段，自评档案都必须有（判定链路只依赖这些字段）
const missingInSf = [...setImp].filter(k => !setSf.has(k));
const extraInSf = [...setSf].filter(k => !setImp.has(k));
t("自评档案覆盖导入档案全部字段（判定链路前提）", missingInSf.length === 0,
  missingInSf.length ? "缺失: " + missingInSf.join(",") : "");
t("自评档案仅多出溯源标记", extraInSf.every(k => k.startsWith("_")),
  "多出: " + extraInSf.join(","));
t("厂商指标字段一致", Object.keys(imp.厂商指标).sort().join(",") === Object.keys(sf.厂商指标).sort().join(","));
t("语义标签字段一致", Object.keys(imp.语义标签).sort().join(",") === Object.keys(sf.语义标签).sort().join(","));
t("自评档案带 _confidence 标记", sf._confidence === "self-report");
t("自评档案带 _source 标记", sf._source === "questionnaire");

console.log("\n=== 3. 同一条判定链路：相同等级 → 相同判定 ===");
// 构造一对「等级完全相同、来源不同」的档案，判定必须一致
const impRec = makeProvisionalRecord({ 疲劳度:55, 专注潜能:88, 压力指数:30 });
const sfRec  = makeSelfRecord({ 疲劳度:55, 专注潜能:88, 压力指数:30 }, "测试", "questionnaire");
t("导入档案等级", JSON.stringify(impRec.语义标签.疲劳等级 + impRec.语义标签.专注等级) === JSON.stringify("中高"),
   impRec.语义标签.疲劳等级 + "/" + impRec.语义标签.专注等级);
t("自评档案等级", JSON.stringify(sfRec.语义标签.疲劳等级 + sfRec.语义标签.专注等级) === JSON.stringify("中高"),
   sfRec.语义标签.疲劳等级 + "/" + sfRec.语义标签.专注等级);
STATE.consecutiveFatigue = 0;
const vImp = judge("疲劳表达", impRec, true).verdict;
STATE.consecutiveFatigue = 0;
const vSf  = judge("疲劳表达", sfRec, true).verdict;
console.log(`     导入档案 → ${vImp}　|　自评档案 → ${vSf}`);
t("两档案判定结果一致（同源判定）", vImp === vSf);
t("判定为假性疲劳", vSf === "假性疲劳");

console.log("\n=== 4. 安全约束对自评档案同样生效 ===");
const hiSelf = makeSelfRecord({ 疲劳度:88, 专注潜能:80, 压力指数:70 }, "耗竭", "questionnaire");
STATE.consecutiveFatigue = 0;
const vHi = judge("疲劳表达", hiSelf, true).verdict;
console.log(`     疲劳度88%自评 → ${vHi}`);
t("自评高危疲劳 → 硬熔断（不督促）", vHi === "真性疲劳");
STATE.consecutiveFatigue = 3;
t("自评档案同样计数熔断", judge("疲劳表达", sfRec, true).verdict === "假性疲劳_熔断");
STATE.consecutiveFatigue = 0;
t("自评档案同样尊重用户主权", judge("疲劳表达", sfRec, false).verdict === "假性疲劳_用户关闭");

console.log("\n=== 5. 对话探针：一句话 → 三维度 ===");
const p1 = probeIntake("今晚脑袋有点沉，但作业还想推一推，心里挺急的");
console.log(`     "${"今晚脑袋有点沉，但作业还想推一推，心里挺急的"}"`);
console.log(`     疲劳=${p1.疲劳度}% 专注=${p1.专注潜能}% 压力=${p1.压力指数}%  命中=${p1.hits.join("/")}  置信=${p1.confidence}`);
t("探针产出三维度", [p1.疲劳度,p1.专注潜能,p1.压力指数].every(v=>typeof v==='number'&&v>=0&&v<=100));
t("命中至少一个信号", p1.hits.length > 0, p1.hits.join("/"));
t("示例句可被解析（提升后）", p1.hits[0] !== "未命中明确信号（按中性先验估算）", p1.hits.join("/"));
const p2 = probeIntake("我现在特别困，集中不了");
t("强疲劳信号 → 疲劳度偏高", p2.疲劳度 >= 50, `疲劳=${p2.疲劳度}%`);

console.log("\n=== 6. 极端输入健壮性 ===");
const empty = scoreIntake({});
t("空答案不抛异常", empty && typeof empty.metrics.疲劳度 === 'number', `疲劳=${empty.metrics.疲劳度}%（中性先验）`);
const pEmpty = probeIntake("");
t("空对话不抛异常", typeof pEmpty.疲劳度 === 'number');
const pWeird = probeIntake("！！！###%%%");
t("无意义输入回退中性先验", typeof pWeird.疲劳度 === 'number', `疲劳=${pWeird.疲劳度}%`);

console.log("\n=== 7. 档案新鲜度与「更新提醒」规则 ===");
// 规则存在且可被找到
const staleRule = PATROL_RULES.find(r => r.id === "staleRecord");
t("存在 staleRecord 巡检规则", !!staleRule);
t("阈值 STALE_DAYS 已定义", typeof STALE_DAYS === "number" && STALE_DAYS > 0, `STALE_DAYS=${STALE_DAYS}`);

// 新鲜度计算
const mkDated = (days, extra) => {
  const d = new Date(); d.setDate(d.getDate() - days);
  return Object.assign({
    档案编号: "T-" + days, 采集日期: d.toISOString().slice(0,10), 采集时段: "上午",
    语义标签: { 疲劳等级:"低", 专注等级:"高", 压力等级:"低", 神经特质:"均衡型" },
    厂商指标: { 疲劳度:30, 专注潜能:80, 压力指数:30, 放松指数:60, Alpha能量:1,Beta能量:1,Theta能量:1,Delta能量:1 }
  }, extra || {});
};
const rNew = mkDated(2), rOld = mkDated(46), rEdge = mkDated(STALE_DAYS);

t("2 天前 → 不陈旧", freshnessOf(rNew).stale === false, `${freshnessOf(rNew).days} 天`);
t("46 天前 → 陈旧", freshnessOf(rOld).stale === true, `${freshnessOf(rOld).days} 天`);
t("恰好 STALE_DAYS 天 → 陈旧（含边界）", freshnessOf(rEdge).stale === true, `${freshnessOf(rEdge).days} 天`);

// 规则 test 行为
t("规则不触发（新档案）", staleRule.test(rNew) === false);
t("规则触发（陈旧档案）", staleRule.test(rOld) === true);

console.log("\n--- 7b. 关键：不误伤自评 / 导入档案 ---");
const sfFresh = makeSelfRecord({ 疲劳度:50, 专注潜能:70, 压力指数:40 }, "均衡型（自评）", "questionnaire");
const dlgFresh = makeSelfRecord({ 疲劳度:50, 专注潜能:70, 压力指数:40 }, "均衡型", "dialogue");
const impRec2 = makeProvisionalRecord({ 疲劳度:50, 专注潜能:70, 压力指数:40 });
t("自评档案（问卷）→ 永不陈旧", freshnessOf(sfFresh) === null);
t("自评档案（对话）→ 永不陈旧", freshnessOf(dlgFresh) === null);
t("导入档案 USER-IMPORT → 永不陈旧", freshnessOf(impRec2) === null);
t("规则不触发自评档案", staleRule.test(sfFresh) === false);
t("规则不触发导入档案", staleRule.test(impRec2) === false);

// 把自评档案的日期手动改老，仍不该触发（因为 _source 标记优先）
const sfAged = Object.assign({}, sfFresh, { 采集日期: "2020-01-01" });
t("即使自评档案日期很老 → 仍不触发", staleRule.test(sfAged) === false, "靠 _source 标记短路");

// 提醒文案与动作
const built = staleRule.build(rOld);
t("提醒含档案编号", built.body.includes("T-46"));
t("提醒含天数", built.body.includes("46"));
t("提醒含采集日期", built.body.includes(rOld.采集日期));
t("提醒带跳转按钮动作", built.action && typeof built.action.fn === "string" && built.action.fn.includes("goIntake"));
t("提醒等级为 info（非紧急）", built.level === "info");

// daysSince 边界
t("daysSince 接受今天 → 0", daysSince(new Date().toISOString().slice(0,10)) === 0);
t("daysSince 非法输入 → null", daysSince("not-a-date") === null && daysSince(undefined) === null);

console.log("\n=== 汇总 ===");
console.log(`自评通道 ${pass}/${total} 通过`);
console.log(pass === total ? ">>> 全部通过" : ">>> 存在失败项");
process.exit(pass === total ? 0 : 1);
