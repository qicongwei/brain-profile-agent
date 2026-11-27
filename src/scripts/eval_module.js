/* ============================================================================
   F6 · 动态状态评估
   目标：每次进入页面都提醒做一次最新评估；每次评估的题目不完全相同。
   出题依据（四条规则叠加）：
     ① 每维度必抽 1 题（保证三维度都有数据）
     ② 时段题：早上问睡眠、下午问午后困倦、晚上问今日消耗
     ③ 分支题：按上次评估结果追问（压力高→压力源，疲劳高→恢复情况，专注低→启动难度）
     ④ 缺口题：当前档案没有实测数据 → 补一道主观校准题
     ⑤ 每维度随机补到 5 题（共 15 题，题库 30 题，避免每次都一样）
   结果：更新当前档案（旧值压入 _history），并显示与上一次的差值。
   ============================================================================ */

/* ---------- 题库：三维度各 10 题（共 30 题） ---------- */
const Q_POOL = {
  fatigue: [
    { id: "f1", dim: "fatigue", text: "过去两小时，你的注意力能维持多久不跑神？",
      opts: [{ t: "基本能一直专注", w: 0.05 }, { t: "偶尔跑神，能自己拉回来", w: 0.30 },
             { t: "频繁跑神，需要反复重启", w: 0.65 }, { t: "盯着屏幕走神，读不进去", w: 0.90 }] },
    { id: "f2", dim: "fatigue", text: "身体上的疲惫感有多明显？",
      opts: [{ t: "没什么感觉", w: 0.05 }, { t: "眼睛有点干涩", w: 0.28 },
             { t: "肩颈发沉，想趴一会儿", w: 0.62 }, { t: "头昏沉，身体在抗拒继续", w: 0.92 }] },
    { id: "f3", dim: "fatigue", text: "如果现在立刻去休息，你觉得自己需要多久能恢复？",
      opts: [{ t: "几分钟走走就行", w: 0.08 }, { t: "十几分钟闭眼休息", w: 0.32 },
             { t: "需要睡一会儿才缓得过来", w: 0.70 }, { t: "感觉怎么都不够", w: 0.93 }] },
    { id: "f4", dim: "fatigue", text: "现在说话或写字的流畅度，和状态好时比？",
      opts: [{ t: "没差别", w: 0.08 }, { t: "稍微慢一点", w: 0.32 },
             { t: "组织语言明显变慢", w: 0.66 }, { t: "话到嘴边想不起来", w: 0.90 }] },
    { id: "f5", dim: "fatigue", text: "对光线、噪音的耐受度怎么样？",
      opts: [{ t: "和平时一样", w: 0.10 }, { t: "有点怕吵", w: 0.34 },
             { t: "声音一大就烦躁", w: 0.66 }, { t: "只想找个安静地方待着", w: 0.90 }] },
    { id: "f6", dim: "fatigue", text: "现在让你再学一小时，你的第一反应是？",
      opts: [{ t: "没问题，正好进入状态", w: 0.06 }, { t: "再撑一小时应该行", w: 0.34 },
             { t: "有点勉强，边学边歇", w: 0.68 }, { t: "完全不现实", w: 0.94 }] },
    { id: "f7", dim: "fatigue", text: "你想站起来走动、喝水、看手机的冲动有多强？",
      opts: [{ t: "没什么冲动", w: 0.08 }, { t: "偶尔想起来", w: 0.32 },
             { t: "隔几分钟就想摸手机", w: 0.66 }, { t: "已经忍不住在刷了", w: 0.88 }] },
    { id: "f8", dim: "fatigue", text: "回忆半小时前读过的内容，清晰吗？",
      opts: [{ t: "很清楚", w: 0.08 }, { t: "大致记得", w: 0.34 },
             { t: "只剩零碎印象", w: 0.68 }, { t: "基本想不起来", w: 0.90 }] },
    { id: "f9", dim: "fatigue", text: "你现在的累，更像「脑子用过头」还是「想睡觉」？",
      opts: [{ t: "都还好，没什么累的感觉", w: 0.06 }, { t: "脑子发木，但人还算清醒", w: 0.38 },
             { t: "主要是犯困，坐着就想闭眼", w: 0.68 }, { t: "两种都有，而且都很重", w: 0.93 }] },
    { id: "f10", dim: "fatigue", text: "现在让你学一个完全没接触过的新知识点，你的抵触感？",
      opts: [{ t: "还有兴趣，愿意啃", w: 0.08 }, { t: "有点懒，但推一把能开始", w: 0.34 },
             { t: "明显排斥，想往后拖", w: 0.68 }, { t: "光是想想就烦", w: 0.91 }] },
  ],
  focus: [
    { id: "c1", dim: "focus", text: "此刻面对手头的任务，你的投入意愿如何？",
      opts: [{ t: "挺想推进的，思路清晰", w: 0.92 }, { t: "能做，但需要一点启动成本", w: 0.62 },
             { t: "不太想碰，觉得枯燥", w: 0.30 }, { t: "完全提不起劲", w: 0.10 }] },
    { id: "c2", dim: "focus", text: "现在做一道需要动脑的题，你有多大信心？",
      opts: [{ t: "很有把握，脑子是转得动的", w: 0.90 }, { t: "应该可以，慢一点而已", w: 0.60 },
             { t: "有点吃力", w: 0.30 }, { t: "大概率做不出来", w: 0.08 }] },
    { id: "c3", dim: "focus", text: "你的思路现在是清楚的还是糊的？",
      opts: [{ t: "很清楚，知道下一步做什么", w: 0.92 }, { t: "大概清楚，细节要捋", w: 0.62 },
             { t: "有点乱，抓不住重点", w: 0.32 }, { t: "一片糊，不知道从哪下手", w: 0.10 }] },
    { id: "c4", dim: "focus", text: "如果现在被打断（消息、敲门），你能多快回到状态？",
      opts: [{ t: "几秒钟就接上", w: 0.90 }, { t: "一两分钟", w: 0.62 },
             { t: "要好一会儿才回得来", w: 0.32 }, { t: "断了就断了，接不回去", w: 0.12 }] },
    { id: "c5", dim: "focus", text: "手头这件事本身，对你有多大吸引力？",
      opts: [{ t: "挺有意思，愿意钻进去", w: 0.90 }, { t: "还行，做完有成就感", w: 0.64 },
             { t: "纯任务，没什么感觉", w: 0.36 }, { t: "很抵触，纯粹在拖", w: 0.12 }] },
    { id: "c6", dim: "focus", text: "回忆刚才看过的公式或概念，能立刻调出来吗？",
      opts: [{ t: "能，很顺", w: 0.90 }, { t: "想一下能想起来", w: 0.60 },
             { t: "得翻回去看", w: 0.30 }, { t: "刚看完就忘了", w: 0.10 }] },
    { id: "c7", dim: "focus", text: "处理细节（核对数字、改格式）时，你的耐心如何？",
      opts: [{ t: "可以，不觉得烦", w: 0.88 }, { t: "能做，但会走神", w: 0.60 },
             { t: "很烦，容易出错", w: 0.30 }, { t: "根本坐不住", w: 0.12 }] },
    { id: "c8", dim: "focus", text: "从「决定开始」到「真的开始」，你现在需要多久？",
      opts: [{ t: "立刻就能开始", w: 0.90 }, { t: "几分钟准备", w: 0.62 },
             { t: "得磨蹭半小时", w: 0.30 }, { t: "一拖再拖，还没开始", w: 0.10 }] },
    { id: "c9", dim: "focus", text: "现在能同时顾上两件事吗（比如边听边记）？",
      opts: [{ t: "没问题，能兼顾", w: 0.90 }, { t: "可以，但另一件容易漏", w: 0.62 },
             { t: "只能顾一件，另一件基本会丢", w: 0.30 }, { t: "光是顾一件就已经满负荷", w: 0.10 }] },
    { id: "c10", dim: "focus", text: "给你一段 500 字的材料，现在能一遍读懂吗？",
      opts: [{ t: "能，读完就能复述要点", w: 0.92 }, { t: "能读懂，但要回看一两句", w: 0.62 },
             { t: "读得进，但读完不知道讲了什么", w: 0.30 }, { t: "眼睛在走，字进不去脑子", w: 0.08 }] },
  ],
  stress: [
    { id: "s1", dim: "stress", text: "想到接下来的截止日期和任务量，你的感受是？",
      opts: [{ t: "心里有数，按计划来就行", w: 0.08 }, { t: "有点紧，但还压得住", w: 0.32 },
             { t: "挺焦虑的，老是想着这事", w: 0.66 }, { t: "一想到就发慌，甚至不想开始", w: 0.92 }] },
    { id: "s2", dim: "stress", text: "最近睡眠或情绪状态怎么样？",
      opts: [{ t: "睡得还行，情绪稳定", w: 0.08 }, { t: "偶尔睡不好或烦躁", w: 0.34 },
             { t: "经常入睡难 / 情绪起伏大", w: 0.68 }, { t: "持续睡不好，明显紧绷", w: 0.92 }] },
    { id: "s3", dim: "stress", text: "有没有一件事在你脑子里反复打转，甩不掉？",
      opts: [{ t: "没有", w: 0.08 }, { t: "偶尔想到", w: 0.34 },
             { t: "经常冒出来", w: 0.66 }, { t: "一直压着，很难专心做别的", w: 0.92 }] },
    { id: "s4", dim: "stress", text: "身体上有没有紧绷感（肩颈、胃、心跳）？",
      opts: [{ t: "没有", w: 0.08 }, { t: "偶尔", w: 0.34 },
             { t: "经常，能感觉到", w: 0.66 }, { t: "一直在，放松不下来", w: 0.90 }] },
    { id: "s5", dim: "stress", text: "对「可能做不完」这件事，你有多担心？",
      opts: [{ t: "不太担心，来得及", w: 0.10 }, { t: "偶尔算一下进度", w: 0.34 },
             { t: "经常算，越算越慌", w: 0.66 }, { t: "已经认定做不完了", w: 0.90 }] },
    { id: "s6", dim: "stress", text: "被别人催进度时，你的反应是？",
      opts: [{ t: "没什么，正常沟通", w: 0.08 }, { t: "有点紧，但能应对", w: 0.32 },
             { t: "明显烦躁或心里一沉", w: 0.66 }, { t: "想躲开，不想面对", w: 0.90 }] },
    { id: "s7", dim: "stress", text: "现在去休息，你会不会有愧疚感？",
      opts: [{ t: "不会，该歇就歇", w: 0.10 }, { t: "有一点点", w: 0.36 },
             { t: "会，觉得在浪费时间", w: 0.68 }, { t: "休息的时候满脑子都是任务", w: 0.90 }] },
    { id: "s8", dim: "stress", text: "对接下来一周，你的感觉更接近哪种？",
      opts: [{ t: "有序，知道该怎么走", w: 0.10 }, { t: "有点满，但能扛", w: 0.34 },
             { t: "失控感明显", w: 0.68 }, { t: "看不到头", w: 0.92 }] },
    { id: "s9", dim: "stress", text: "脑子里有没有「这件事必须做好、不能出错」的念头？",
      opts: [{ t: "没有，做砸了也能接受", w: 0.08 }, { t: "偶尔闪过，不影响", w: 0.34 },
             { t: "一直在，做事时绷着", w: 0.70 }, { t: "想到就发紧，甚至不敢开始", w: 0.92 }] },
    { id: "s10", dim: "stress", text: "现在的心跳和呼吸，比平时快吗？",
      opts: [{ t: "没注意，应该和平常一样", w: 0.06 }, { t: "稍微快一点", w: 0.36 },
             { t: "明显偏快，胸口有点闷", w: 0.72 }, { t: "心跳很重，呼吸变浅", w: 0.93 }] }

  ]
};

/* ---------- 时段专属题：每次必出 1 道 ---------- */
const Q_SLOT = {
  morning: { id: "t_m", dim: "fatigue", text: "昨晚睡得怎么样？（早上这一题必问）",
    opts: [{ t: "睡得够，起来是清醒的", w: 0.08 }, { t: "还行，稍微有点没睡够", w: 0.30 },
           { t: "睡得晚，起来发懵", w: 0.64 }, { t: "基本没睡好，一整天都在补", w: 0.90 }] },
  afternoon: { id: "t_a", dim: "fatigue", text: "午后这段时间，困意有多强？（下午这一题必问）",
    opts: [{ t: "没有困意", w: 0.08 }, { t: "有点困，但能扛", w: 0.32 },
           { t: "眼皮发沉，效率明显下降", w: 0.66 }, { t: "已经撑不住，只想躺下", w: 0.90 }] },
  evening: { id: "t_e", dim: "fatigue", text: "今天一整天下来，消耗感如何？（晚上这一题必问）",
    opts: [{ t: "还行，还有余力", w: 0.10 }, { t: "有点累，但不影响继续", w: 0.34 },
           { t: "消耗明显，想尽快收工", w: 0.68 }, { t: "已经空了，什么都不想干", w: 0.92 }] }
};

/* ---------- 分支题：按上次评估结果触发 ---------- */
const Q_BRANCH = {
  highStress: { id: "b_stress", dim: "stress", text: "上次你压力偏高——这几天压力源有变化吗？",
    opts: [{ t: "缓解了不少", w: 0.12 }, { t: "差不多，还是那样", w: 0.46 },
           { t: "更重了", w: 0.78 }, { t: "一直在硬扛，没缓解过", w: 0.92 }] },
  highFatigue: { id: "b_fatigue", dim: "fatigue", text: "上次评估疲劳较高，这一段的恢复情况如何？",
    opts: [{ t: "休息过了，恢复得不错", w: 0.10 }, { t: "好一些，但没完全缓过来", w: 0.40 },
           { t: "基本没恢复", w: 0.72 }, { t: "比上次还累", w: 0.92 }] },
  lowFocus: { id: "b_focus", dim: "focus", text: "上次专注偏低，现在启动任务还困难吗？",
    opts: [{ t: "好多了，能直接开始", w: 0.88 }, { t: "还是要磨一会儿", w: 0.58 },
           { t: "和上次差不多", w: 0.30 }, { t: "更难了", w: 0.10 }] },
  noDevice: { id: "b_nodevice", dim: "focus", text: "你现在没有设备数据，我只能靠主观判断——你觉得自己的状态起伏大吗？",
    opts: [{ t: "很稳定，基本一致", w: 0.80 }, { t: "有些波动", w: 0.58 },
           { t: "起伏比较大", w: 0.34 }, { t: "我自己也说不准", w: 0.18 }] }
};

/* ---------- 当前这一轮实际出的题（页签来回切换不重抽） ---------- */
let CURRENT_QUESTIONS = [];

function slotOfHour(h){
  if(h >= 5 && h < 12) return "morning";
  if(h >= 12 && h < 18) return "afternoon";
  return "evening";
}

function pickOne(arr){
  return arr[Math.floor(Math.random() * arr.length)];
}

function latestSelfRecord(){
  const pool = (typeof allRecords === "function") ? allRecords() : (typeof RECORDS !== "undefined" ? RECORDS : []);
  const mine = pool.filter(r => r && (r._source === "questionnaire" || r._source === "dialogue" || /^USER-/.test(r.档案编号 || "")));
  return mine.length ? mine[mine.length - 1] : null;
}

/* 按四类规则生成这一轮的问卷 */
const PER_DIM = 5;   // 每个维度 5 题（共 15 题）。3 题时单题答偏就占该维度 1/3，
               // 也分不清"整体偏低"与"某个角度特别差"；5 题才够做维度内一致性检验

function shuffleArr(arr){
  const a = arr.slice();
  for(let i = a.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function buildQuestionnaire(){
  const hour = new Date().getHours();
  const slot = slotOfHour(hour);
  const last = latestSelfRecord();
  const cur = (typeof activeRecord === "function") ? activeRecord() : null;

  const byDim = { fatigue: [], focus: [], stress: [] };
  const put = q => {
    if(!q || !byDim[q.dim]) return;
    if(byDim[q.dim].some(x => x.id === q.id)) return;
    if(byDim[q.dim].length >= PER_DIM) return;   // 单维度最多 5 题，保证总题数恒为 15
    byDim[q.dim].push(q);
  };

  // ① 时段题：按当前时刻必出 1 道
  if(Q_SLOT[slot]) put(Q_SLOT[slot]);

  // ② 分支题：读上一次评估结果
  if(last && last.语义标签){
    const t = last.语义标签;
    if(t.压力等级 === "高") put(Q_BRANCH.highStress);
    if(t.疲劳等级 === "高") put(Q_BRANCH.highFatigue);
    if(t.专注等级 === "低") put(Q_BRANCH.lowFocus);
  }

  // ③ 缺口题：当前档案没有实测频段，补一道主观校准
  if(cur && !cur.实测频段) put(Q_BRANCH.noDevice);

  // ④ 每维度随机补到 5 题（题库 10 选 5，每次都不同）
  ["fatigue", "focus", "stress"].forEach(dim => {
    const pool = shuffleArr(Q_POOL[dim]);
    for(const q of pool){
      if(byDim[dim].length >= PER_DIM) break;
      if(!byDim[dim].some(x => x.id === q.id)) byDim[dim].push(q);
    }
  });

  // ⑤ 合并、打散；首题固定 fatigue（开场更自然）
  const uniq = [...byDim.fatigue, ...byDim.focus, ...byDim.stress];
  const mixed = shuffleArr(uniq);
  const fi = mixed.findIndex(q => q.dim === "fatigue");
  if(fi > 0){ const t = mixed[0]; mixed[0] = mixed[fi]; mixed[fi] = t; }
  return mixed;
}

function ensureQuestions(force){
  if(force || !CURRENT_QUESTIONS.length){
    CURRENT_QUESTIONS = buildQuestionnaire();
  }
  return CURRENT_QUESTIONS;
}

/* ---------- 时间差 ---------- */
function hoursSince(iso){
  if(!iso) return null;
  const t = new Date(iso).getTime();
  if(isNaN(t)) return null;
  return (Date.now() - t) / 3600000;
}

function humanSince(h){
  if(h === null) return "";
  if(h < 1) return "刚刚";
  if(h < 24) return Math.round(h) + " 小时前";
  return Math.floor(h / 24) + " 天前";
}

/* ---------- 首屏状态条 ---------- */
function renderEvalBar(){
  const old = document.getElementById("evalBar");
  if(old) old.remove();
  if(window.__evalDoneThisSession) return;

  const last = latestSelfRecord();
  const h = last ? hoursSince(last._evalAt || last.采集日期) : null;

  let main, sub, urgent;
  if(!last){
    main = "还没有做过状态评估";
    sub = "15 道题，约 3 分钟";
    urgent = true;
  } else if(h !== null && h < 6){
    main = humanSince(h) + "刚评估过";
    sub = "想更新可以再评一次";
    urgent = false;
  } else if(h !== null && h < 24){
    main = "距上次评估 " + humanSince(h);
    sub = "建议更新一下，状态是会变的";
    urgent = true;
  } else {
    main = "距上次评估 " + humanSince(h);
    sub = "数据偏旧，先做一次最新评估";
    urgent = true;
  }

  const bar = document.createElement("div");
  bar.id = "evalBar";
  bar.className = "evalbar" + (urgent ? " urgent" : "");
  bar.innerHTML = `
    <div class="evb-main"><span class="evb-dot"></span><b>${main}</b><span class="evb-sub">${sub}</span></div>
    <button class="pbtn" onclick="startEval()">${last ? "重新评估" : "现在评估"}</button>`;

  const tb = (typeof document.querySelector === "function") ? document.querySelector(".topbar") : null;
  if(tb && tb.parentNode){
    tb.parentNode.insertBefore(bar, tb.nextSibling);
  } else if(document.body && typeof document.body.insertBefore === "function"){
    document.body.insertBefore(bar, document.body.firstChild);
  }
  // 测试桩等无 body 环境：静默跳过，不影响其余逻辑
}

function startEval(){
  ensureQuestions(true);
  if(typeof switchView === "function") switchView("intake");
  if(typeof renderIntakeView === "function") renderIntakeView();
}

function markEvalDone(){
  window.__evalDoneThisSession = true;
  const bar = document.getElementById("evalBar");
  if(bar) bar.remove();
}

/* ---------- 与上一次的差值 ---------- */
function renderEvalDelta(rec, metrics){
  const box = document.getElementById("iqDelta");
  if(!box) return;

  // 就地更新模式下，池里只有一条"我的档案"，差值来自它自带的 _history
  let prev = null, pm = null;
  if(rec && Array.isArray(rec._history) && rec._history.length){
    prev = rec._history[rec._history.length - 1];
    pm = prev;
  } else {
    const pool = (typeof allRecords === "function") ? allRecords() : [];
    const mine = pool.filter(r => r !== rec && r.厂商指标 && (r._source === "questionnaire" || r._source === "dialogue" || /^USER-/.test(r.档案编号 || "")));
    if(!mine.length){
      box.innerHTML = `<div class="evd-first">这是你的<b>第一次评估</b>，已作为基线。下次再评估时，这里会显示变化。</div>`;
      return;
    }
    const p = mine[mine.length - 1];
    prev = p; pm = p.厂商指标;
  }
  const rows = [
    { k: "疲劳度",   good: false },
    { k: "专注潜能", good: true },
    { k: "压力指数", good: false }
  ].map(x => {
    const a = Number(pm[x.k]) || 0;
    const b = Number(metrics[x.k]) || 0;
    const d = b - a;
    const worse = x.good ? d < 0 : d > 0;
    const cls = Math.abs(d) < 2 ? "flat" : (worse ? "bad" : "good");
    const sign = d > 0 ? "+" : "";
    return `<div class="evd-row">
      <span class="evd-k">${x.k}</span>
      <span class="evd-v">${a}% → <b>${b}%</b></span>
      <span class="evd-d ${cls}">${sign}${d}</span>
    </div>`;
  }).join("");

  const when = prev._evalAt ? new Date(prev._evalAt) : null;
  const label = when
    ? `${when.getMonth() + 1} 月 ${when.getDate()} 日 ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`
    : prev.采集日期;

  box.innerHTML = `
    <div class="evd-head">与上次评估（${label}）相比</div>
    ${rows}`;
}
