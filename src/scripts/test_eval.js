/* 动态评估出题规则单测 */
const fs = require("fs");
const src = fs.readFileSync("eval_module.js", "utf8");

function build(pool) {
  return new Function(`
    var __pool = ${JSON.stringify(pool)};
    function allRecords(){ return __pool; }
    function activeRecord(){ return __pool.length ? __pool[0] : null; }
    ${src}
    return { buildQuestionnaire, slotOfHour, ensureQuestions, hoursSince, Q_SLOT, Q_BRANCH, Q_POOL };
  `)();
}

let pass = 0, fail = 0;
const chk = (n, c, extra) => {
  if (c) { pass++; console.log("  OK   " + n); }
  else { fail++; console.log("  FAIL " + n + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); }
};

const EMPTY = [];
const api0 = build(EMPTY);

console.log("=== 1. 首次评估（无历史）===");
const q1 = api0.buildQuestionnaire();
chk("题量 15 题", q1.length === 15, q1.length);
const dimCount = d => q1.filter(q => q.dim === d).length;
chk("每维度恰好 5 题", dimCount("fatigue") === 5 && dimCount("focus") === 5 && dimCount("stress") === 5,
    "fatigue=" + dimCount("fatigue") + " focus=" + dimCount("focus") + " stress=" + dimCount("stress"));
chk("第一题是疲劳维度", q1[0].dim === "fatigue", q1[0].dim);
chk("含时段专属题", q1.some(q => q.id.startsWith("t_")), q1.map(q => q.id));
chk("不含分支题（无历史）", !q1.some(q => q.id.startsWith("b_")), q1.map(q => q.id));
chk("三维度齐全", new Set(q1.map(q => q.dim)).size === 3, [...new Set(q1.map(q => q.dim))]);
chk("每题 4 个选项", q1.every(q => q.opts.length === 4), q1.map(q => q.opts.length));
chk("无重复题目", new Set(q1.map(q => q.id)).size === q1.length);

console.log("\n=== 2. 有历史且压力高 → 触发分支题 ===");
const REC_STRESS = [{
  档案编号: "USER-001", _source: "questionnaire",
  语义标签: { 疲劳等级: "中", 专注等级: "高", 压力等级: "高" },
  厂商指标: { 疲劳度: 50, 专注潜能: 80, 压力指数: 78 }
}];
const api1 = build(REC_STRESS);
const q2 = api1.buildQuestionnaire();
chk("含压力分支题", q2.some(q => q.id === "b_stress"), q2.map(q => q.id));
chk("不含疲劳分支题（疲劳中）", !q2.some(q => q.id === "b_fatigue"), q2.map(q => q.id));

console.log("\n=== 3. 疲劳高 + 专注低 → 两题都触发 ===");
const REC_BOTH = [{
  档案编号: "USER-002", _source: "questionnaire",
  语义标签: { 疲劳等级: "高", 专注等级: "低", 压力等级: "低" },
  厂商指标: { 疲劳度: 78, 专注潜能: 40, 压力指数: 20 }
}];
const api2 = build(REC_BOTH);
const q3 = api2.buildQuestionnaire();
chk("含疲劳分支题", q3.some(q => q.id === "b_fatigue"), q3.map(q => q.id));
chk("含专注分支题", q3.some(q => q.id === "b_lowfocus") || q3.some(q => q.id === "b_focus"), q3.map(q => q.id));

console.log("\n=== 4. 无设备档案 → 补校准题 ===");
const REC_NODEV = [{
  档案编号: "USER-003", _source: "questionnaire",
  语义标签: { 疲劳等级: "中", 专注等级: "中", 压力等级: "中" },
  厂商指标: { 疲劳度: 50, 专注潜能: 60, 压力指数: 40 }
}];
const api3 = build(REC_NODEV);
const q4 = api3.buildQuestionnaire();
chk("含无设备校准题", q4.some(q => q.id === "b_nodevice"), q4.map(q => q.id));

console.log("\n=== 5. 随机性：多次生成不完全相同 ===");
const sets = [];
for (let i = 0; i < 6; i++) {
  sets.push(api0.buildQuestionnaire().map(q => q.id).sort().join("|"));
}
const uniq = new Set(sets);
chk("6 次至少产生 2 种不同组合", uniq.size >= 2, "不同组合数=" + uniq.size);

console.log("\n=== 6. 时段划分 ===");
chk("9 点 → morning", api0.slotOfHour(9) === "morning", api0.slotOfHour(9));
chk("14 点 → afternoon", api0.slotOfHour(14) === "afternoon", api0.slotOfHour(14));
chk("21 点 → evening", api0.slotOfHour(21) === "evening", api0.slotOfHour(21));
chk("凌晨 2 点 → evening", api0.slotOfHour(2) === "evening", api0.slotOfHour(2));

console.log("\n=== 7. 题库规模 ===");
const total = api0.Q_POOL.fatigue.length + api0.Q_POOL.focus.length + api0.Q_POOL.stress.length;
chk("题库共 30 题", total === 30, total);
chk("每维度 10 题",
  api0.Q_POOL.fatigue.length === 10 && api0.Q_POOL.focus.length === 10 && api0.Q_POOL.stress.length === 10,
  [api0.Q_POOL.fatigue.length, api0.Q_POOL.focus.length, api0.Q_POOL.stress.length]);
chk("题库 id 全局唯一",
  new Set([...api0.Q_POOL.fatigue, ...api0.Q_POOL.focus, ...api0.Q_POOL.stress].map(q => q.id)).size === 30);

console.log("\n=== 8. 题库中每题 4 选项且权重递增方向正确 ===");
const allQ = [...api0.Q_POOL.fatigue, ...api0.Q_POOL.focus, ...api0.Q_POOL.stress];
chk("全部 4 选项", allQ.every(q => q.opts.length === 4));
chk("fatigue 权重递增", api0.Q_POOL.fatigue.every(q => q.opts[0].w < q.opts[3].w));
chk("focus 权重递减（越高越好）", api0.Q_POOL.focus.every(q => q.opts[0].w > q.opts[3].w));
chk("stress 权重递增", api0.Q_POOL.stress.every(q => q.opts[0].w < q.opts[3].w));

console.log("\n" + "=".repeat(50));
console.log("通过 " + pass + " / " + (pass + fail) + (fail === 0 ? "  >>> 全部通过" : "  >>> 有失败项"));
process.exit(fail === 0 ? 0 : 1);
