/* 意图识别 + 计划通道 逻辑单测（纯 Node，无需浏览器）
   覆盖：槽位抽取 / 计划优先 / 多轮增量调整 / 判定互锁 / 定向追问 */
const fs = require("fs");

const dlgSrc  = fs.readFileSync("dialog_module.js", "utf8");
const planSrc = fs.readFileSync("plan_module.js", "utf8");
const api = new Function(
  dlgSrc + "\n" + planSrc + "\n" +
  "; return { dialogAnswer, analyzeSlots, planChannel, planCtxGet, planCtxSet, planCtxClear, " +
  "planAdjust, parsePlan, evaluatePlan, revisePlan, ansHtml, DLG_RULES, SLOT };"
)();

const REQ = {
  档案编号: "TEST-01", 姓名: "测试",
  语义标签: { 疲劳等级: "中", 专注等级: "高", 神经特质: "Beta主导型", 压力等级: "低" },
  厂商指标: { 疲劳度: 50, 专注潜能: 87, 压力指数: 15 },
  原生指标: { 脑力指数: 82, 脑区均衡度: 3.1, 优势脑区: "F3", 弱势脑区: "F8" },
  实测频段: { Delta: 31, Theta: 18, Alpha: 21, Beta: 30 },
  采集日期: "2026-11-01", 采集时段: "上午", 原始数据指针: { 文件: "t.xls", 采样率: "170.6Hz", 点位: ["Fp1", "Fp2"], 段数: 30 }
};

const HIGH = JSON.parse(JSON.stringify(REQ));
HIGH.语义标签.疲劳等级 = "高";
HIGH.厂商指标.疲劳度 = 78;

let pass = 0, fail = 0;
const chk = (name, cond, extra) => {
  if (cond) { pass++; console.log("  OK   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); }
};
const ask = (t, r) => api.dialogAnswer(t, r || REQ) || { text: "", verdict: "null" };

console.log("=== 1. 槽位抽取 ===");
const s1 = api.analyzeSlots("帮我排个学习计划", REQ);
chk("识别为计划意图", s1.planIntent === true, s1);
const s2 = api.analyzeSlots("我的疲劳度是多少", REQ);
chk("指标句不算计划", s2.planIntent === false && s2.metric === true, s2);
const s3 = api.analyzeSlots("晚上学数学", REQ);
chk("任务+时段", s3.task === true && s3.time === true, s3);

console.log("\n=== 2. 计划类问题必须落到计划（不能被泛建议吞掉）===");
api.planCtxClear();
const a1 = ask("帮我排个计划");
chk("走计划通道", a1.verdict === "计划建议", a1.verdict);
chk("给出时段/任务表单或排期", /piStart|时段/.test(a1.text), a1.text.slice(0, 60));

const a2 = ask("晚上学数学，帮我安排一下");
chk("只给任务也能排", a2.verdict === "计划建议", a2.verdict);
chk("按晚上推时段 19:00", /19:00/.test(a2.text), a2.text.slice(0, 80));
chk("已写入计划上下文", !!api.planCtxGet().plan, api.planCtxGet().plan && api.planCtxGet().plan.startH);

console.log("\n=== 3. 多轮增量调整（关键需求）===");
const before = api.planCtxGet().plan.durMin;
const a3 = ask("太长了，缩短一点");
chk("识别为调整", /缩短|总时长/.test(a3.text), a3.text.slice(0, 80));
chk("总时长确实变短", api.planCtxGet().plan.durMin < before, [before, api.planCtxGet().plan.durMin]);
chk("说明改了什么", /总时长/.test(a3.text), a3.text.slice(0, 120));

api.planCtxClear();
const mk = api.parsePlan("今晚7点到10点写数学，然后背单词");
api.planCtxSet(mk, api.evaluatePlan(mk, REQ), api.revisePlan(mk, REQ, api.evaluatePlan(mk, REQ)), "test");
const a4 = ask("先做背单词");
chk("顺序调整被识别", /提到最前/.test(a4.text) || api.planCtxGet().plan.items[0].name === "背诵",
   api.planCtxGet().plan.items.map(x => x.name));

const a5 = ask("21点结束吧");
chk("改结束时间被识别", /结束时间|21:00/.test(a5.text), a5.text.slice(0, 80));

console.log("\n=== 4. 判定内核互锁：高疲劳不给长计划 ===");
api.planCtxClear();
const h1 = ask("帮我排个计划：晚上学数学，三小时", HIGH);
chk("高疲劳仍走计划通道", h1.verdict === "计划建议", h1.verdict);
chk("上限被压到 1 小时以内或明确劝停", /1\.0 小时|先别按计划学|熔断/.test(h1.text), h1.text.slice(0, 90));

console.log("\n=== 5. 指标问答 / 建议不被计划通道抢走 ===");
const q1 = ask("我的疲劳度是多少");
chk("疲劳度 → 指标解读", q1.verdict === "指标解读", q1.verdict);
chk("带数值与百分比", /50%/.test(q1.text), q1.text.slice(0, 40));
const q2 = ask("我适合几点学习");
chk("时段建议 → 计划建议", q2.verdict === "计划建议" && /上午/.test(q2.text), q2.text.slice(0, 50));
const q3 = ask("怎么提高专注");
chk("提升建议含可执行项", q3.verdict === "计划建议" && /热身|切小|恢复|睡/.test(q3.text), q3.text.slice(0, 60));

console.log("\n=== 6. 置信度不足 → 定向追问（不猜）===");
const w1 = ask("今天天气不错");
chk("完全无关句交回判定内核", w1.verdict === "null", w1.verdict);
const w2 = ask("指标的事");
chk("有领域词但方向不明 → 追问", w2.verdict === "信息不足", w2.verdict);
chk("追问给出可选方向", /疲劳度|排计划|学不动/.test(w2.text), w2.text.slice(0, 60));
const w3 = ask("那个东西怎么说");
chk("指代不明 → 追问而不是硬答", /你是想问|没认准/.test(w3.text), w3.text.slice(0, 50));

console.log("\n=== 7. 回答排版：结论先行、要点不超过 3 条 ===");
["我现在状态怎么样", "我的疲劳度是多少", "学不动了是什么意思", "我适合几点学习"].forEach(t => {
  const r = ask(t);
  const heads = (r.text.match(/class="ahead"/g) || []).length;
  const pts = (r.text.match(/class="apoint"[\s\S]*?<\/ul>/g) || []);
  const liCount = pts.length ? (pts[0].match(/<li>/g) || []).length : 0;
  chk("「" + t + "」有一行结论", heads === 1, heads);
  chk("「" + t + "」要点 ≤ 3", liCount <= 3, liCount);
});

console.log("\n=== 8. 详情默认折叠（判定不抢视觉）===");
const r1 = ask("我的频段分布怎么样");
chk("明细在 details 里", /<details class="amore">/.test(r1.text), r1.text.slice(0, 40));
chk("details 默认不 open", !/<details class="amore" open/.test(r1.text));

console.log("\n" + "=".repeat(50));
console.log("通过 " + pass + " / " + (pass + fail) + (fail === 0 ? "  >>> 全部通过" : "  >>> 有失败项"));
process.exit(fail === 0 ? 0 : 1);
