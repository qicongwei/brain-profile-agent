/* 计划评审逻辑单测：解析 / 评估 / 改造 */
const fs = require("fs");
const src = fs.readFileSync("plan_module.js", "utf8");
const api = new Function(src + "; return { parsePlan, evaluatePlan, revisePlan, fmtHM, slotQuality };")();

const REQ = {
  档案编号: "TEST-01", 姓名: "测试",
  语义标签: { 疲劳等级: "中", 专注等级: "高", 神经特质: "Beta主导型", 压力等级: "低" },
  厂商指标: { 疲劳度: 50, 专注潜能: 87, 压力指数: 15 }
};

let pass = 0, fail = 0;
const chk = (name, cond, extra) => {
  if (cond) { pass++; console.log("  OK   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); }
};

console.log("=== 1. 解析：正常计划 ===");
const p1 = api.parsePlan("今晚7点到11点写数学，然后背50个单词");
chk("能解析出计划", !!p1, p1);
chk("开始时间 19 点", p1 && p1.startH === 19, p1 && p1.startH);
chk("时长 240 分钟", p1 && p1.durMin === 240, p1 && p1.durMin);
chk("识别 2 个任务", p1 && p1.items.length === 2, p1 && p1.items.map(x => x.name));
chk("数学负荷=3", p1 && p1.items[0].load === 3, p1 && p1.items[0]);
chk("背诵负荷=1", p1 && p1.items[1].load === 1, p1 && p1.items[1]);

console.log("\n=== 2. 解析：不该误判的句子 ===");
["我学不动了", "帮我排一下学习计划", "我现在状态怎么样", "今天天气怎么样", "我昨天7点到10点学了数学吗"]
  .forEach(s => {
    const r = api.parsePlan(s);
    const expectNull = s !== "我昨天7点到10点学了数学吗";
    chk("「" + s + "」" + (expectNull ? " → null" : " → 可解析"), expectNull ? r === null : !!r, r && r.startH);
  });

console.log("\n=== 3. 解析：不同时间写法 ===");
const p2 = api.parsePlan("下午3点到5点做题");
chk("下午3点 → 15", p2 && p2.startH === 15, p2 && p2.startH);
const p3 = api.parsePlan("上午9点到11点写论文");
chk("上午9点 → 9", p3 && p3.startH === 9, p3 && p3.startH);
const p4 = api.parsePlan("19:00-22:00 复习");
chk("19:00 → 19", p4 && p4.startH === 19, p4 && p4.startH);
chk("19-22 共 180 分钟", p4 && p4.durMin === 180, p4 && p4.durMin);

console.log("\n=== 4. 评估：超长无休息的计划 ===");
const ev1 = api.evaluatePlan(p1, REQ);
chk("结论=不适合", ev1.verdict === "不适合", ev1.verdict);
chk("命中 R1 时长", ev1.issues.some(x => x.id === "R1"), ev1.issues.map(x => x.id));
chk("命中 R2 休息", ev1.issues.some(x => x.id === "R2"), ev1.issues.map(x => x.id));
chk("可承受 3 小时", ev1.cap.hours === 3, ev1.cap);

console.log("\n=== 5. 改造：缩短 + 重排 + 插休息 ===");
const rv1 = api.revisePlan(p1, REQ, ev1);
chk("总时长不超过 3 小时", rv1.totalH <= 3.02, rv1.totalH);
chk("数学排在背诵前面", rv1.rows.filter(x=>!x.rest)[0].name === "数学", rv1.rows.map(x => x.name));
chk("含休息段", rv1.rows.some(x => x.rest), rv1.brkCount);
chk("单段不超过 60 分钟", rv1.rows.filter(x=>!x.rest).every(x => x.dur <= 60), rv1.rows.map(x => x.dur));
chk("有改动说明", rv1.changes.length >= 2, rv1.changes);

console.log("\n=== 6. 评估：疲劳高 → 承受线收紧 ===");
const HIGH = JSON.parse(JSON.stringify(REQ));
HIGH.语义标签.疲劳等级 = "高";
HIGH.厂商指标.疲劳度 = 78;
const ev2 = api.evaluatePlan(p4, HIGH);
chk("高疲劳可承受 1 小时", ev2.cap.hours === 1, ev2.cap);
chk("3 小时计划被判不适合", ev2.verdict === "不适合", ev2.verdict);

console.log("\n=== 7. 时段系数 ===");
chk("Beta 上午优于晚上", api.slotQuality(9, "Beta主导型") > api.slotQuality(20, "Beta主导型"),
  [api.slotQuality(9, "Beta主导型"), api.slotQuality(20, "Beta主导型")]);
chk("Theta 晚上优于上午", api.slotQuality(20, "Theta主导型") > api.slotQuality(9, "Theta主导型"),
  [api.slotQuality(20, "Theta主导型"), api.slotQuality(9, "Theta主导型")]);

console.log("\n=== 8. 短计划：应通过 ===");
const p5 = api.parsePlan("上午9点到10点写数学");
const ev3 = api.evaluatePlan(p5, REQ);
chk("1 小时数学 → 不触发 R1", !ev3.issues.some(x => x.id === "R1"), ev3.issues.map(x => x.id));
chk("结论不是不适合", ev3.verdict !== "不适合", ev3.verdict);

console.log("\n" + "=".repeat(50));
console.log("通过 " + pass + " / " + (pass + fail) + (fail === 0 ? "  >>> 全部通过" : "  >>> 有失败项"));
process.exit(fail === 0 ? 0 : 1);
