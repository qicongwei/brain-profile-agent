/* 探针：把自由聊天式输入喂给对话层，看命中情况 */
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const src = fs.readFileSync(path.join(dir, "dialog_module.js"), "utf8");
const pool = JSON.parse(fs.readFileSync(path.join(dir, "cohort.json"), "utf8"));
const rec = pool.档案[0];

const api = new Function(src + "\nreturn { dialogAnswer, isOffTopic, dialogFallback };")();

const INPUTS = [
  "你好",
  "谢谢",
  "我今天心情不太好",
  "我室友天天打游戏吵得我睡不着",
  "帮我写个自我介绍",
  "你觉得我适合学文科还是理科",
  "你能陪我说说话吗",
  "推荐几本书给我",
  "我该怎么和父母沟通",
  "我要考试了有点慌",
  "我明天要面试，紧张",
  "晚安",
  "1+1 等于几",
  "你觉得自律重要吗",
  "我坚持不下去了",
  "我最近总是熬夜",
  "你觉得我这个人怎么样",
  "考研还是就业，我该怎么选",
];

let hit = 0, bound = 0, miss = 0;
for (const s of INPUTS) {
  const d = api.dialogAnswer(s, rec);
  let tag;
  if (d) { tag = "命中 " + d._rule; hit++; }
  else if (api.isOffTopic(s)) { tag = "能力边界（明确拒答）"; bound++; }
  else { tag = "★ 落空 → 走判定内核/兜底"; miss++; }
  const pad = s + " ".repeat(Math.max(0, 24 - [...s].length * 2));
  console.log(pad + " → " + tag);
}
console.log("\n命中 " + hit + " / 边界 " + bound + " / ★落空 " + miss + "  （共 " + INPUTS.length + "）");
