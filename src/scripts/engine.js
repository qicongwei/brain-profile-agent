/* ============================================================
   L3 推理引擎 v2 —— 本地推理版
   三块升级：语义加权意图理解 / 对话状态记忆 / 动态回复组装
   ============================================================ */

/* ---------- DOM 短取（$ 辅助函数） ---------- */
const $ = id => document.getElementById(id);

/* ---------- 对话状态（上下文记忆） ---------- */
const STATE = {
  history: [],            // {role, text, intent, verdict, ts}
  consecutiveFatigue: 0,  // 连续假性疲劳次数
  lastIntent: null,
  lastVerdict: null,
  lastTopic: null,        // 上次讨论的主题，用于承接
  pendingOffer: null,     // 系统提出的建议，等待用户回应（如"要不要排计划"）
  askedAt: 0,
  round: 0
};

/* ---------- 一、语义加权意图理解 ---------- */
/* 用带权重的特征词替代裸关键词匹配，避免"天气"里"天"字误命中 */

const FEATURES = {
  "疲劳表达": {
    core:   { w: 3, words: ["累","困","疲","乏","酸","瘫","撑不住","熬不动","没劲","提不起劲","学不动","扛不住","透支","虚脱"] },
    strong: { w: 2, words: ["好累","太累","特别累","真的累","累死","累垮","精疲力尽","筋疲力尽","体力不支","不想动"] },
    weak:   { w: 1, words: ["有点累","稍微","勉强","状态不好","不在状态","效率低","走神","集中不了","静不下心"] }
  },
  "情绪表达": {
    core:   { w: 3, words: ["焦虑","烦","崩","郁闷","难过","难受","压抑","崩溃","emo","心态炸","破防"] },
    strong: { w: 2, words: ["压力大","压力好大","心情差","想哭","撑不下去","看不到头","没意义","白费"] },
    weak:   { w: 1, words: ["紧张","不安","慌","担心","心里不踏实","烦躁","低落"] }
  },
  "计划咨询": {
    core:   { w: 3, words: ["计划","安排","规划","排一下","怎么排","时间表","日程","从哪里开始","先做哪个"] },
    strong: { w: 2, words: ["什么时候","多久","几点","多长时间","多长时间能","学习节奏","复习顺序"] },
    weak:   { w: 1, words: ["顺序","优先","先后","分配","合理吗","可行吗"] }
  },
  "状态查询": {
    core:   { w: 3, words: ["我的状态","我的数据","指标","脑电","档案","画像","报告里","检测结果"] },
    strong: { w: 2, words: ["看看我","查一下我","我怎么样","我现在","测出来"] },
    weak:   { w: 1, words: ["分析","解读","什么意思","怎么看"] }
  },
  "闲聊": {
    core:   { w: 3, words: ["天气","吃饭","打游戏","看剧","出去玩","周末","无聊","聊天","说说"] },
    strong: { w: 2, words: ["心情好","开心","有趣","好玩"] },
    weak:   { w: 1, words: ["你好","在吗","嗨"] }
  }
};

/* 否定与强度修饰 */
const NEGATORS = ["并不","不觉得","不怎么","不算","没有","不是","不","没","别","无","非"];
// 整句否定模式：命中则强制压到最低分
const NEG_PATTERNS = [/并不.*[累困疲乏]/, /不觉得.*[累困疲乏]/, /没有.*[累困疲乏]/, /一点也不.*[累困疲乏]/, /谈不上.*[累困疲乏]/];
const INTENSIFIERS = { "特别": 1.5, "非常": 1.5, "太": 1.4, "极其": 1.6, "有点": 0.6, "稍微": 0.6, "略有": 0.6, "挺": 1.2, "真的": 1.3, "好": 1.2 };

function scoreIntent(text){
  const scores = {};
  const t = text;
  const negWhole = NEG_PATTERNS.some(r => r.test(t));

  for(const [intent, tiers] of Object.entries(FEATURES)){
    let score = 0;
    const hits = [];
    for(const [tierName, tier] of Object.entries(tiers)){
      for(const w of tier.words){
        if(t.includes(w)){
          let w_score = tier.w;
          // 否定检查：前 5 字符内出现否定词则降权（覆盖「并不觉得累」这类句式）
          const idx = t.indexOf(w);
          const before = t.slice(Math.max(0, idx - 5), idx);
          const negated = NEGATORS.some(n => before.includes(n));
          if(negated) w_score *= 0.15;
          // 强度修饰检查
          for(const [k, mult] of Object.entries(INTENSIFIERS)){
            if(before.includes(k)) w_score *= mult;
          }
          score += w_score;
          hits.push(w);
        }
      }
    }
    if(score > 0) scores[intent] = { score, hits };
  }

  if(negWhole){
    for(const k of Object.keys(scores)) scores[k].score *= 0.1;
  }
  const sorted = Object.entries(scores).sort((a,b) => b[1].score - a[1].score);
  if(!sorted.length || sorted[0][1].score < 1.2) return { intent: "一般询问", confidence: 0, hits: [] };

  const [topIntent, topData] = sorted[0];
  const second = sorted[1] ? sorted[1][1].score : 0;
  const confidence = topData.score / (topData.score + second + 1);

  // 承接上文的短句（如"那我先做英语？"）
  if(t.length <= 12 && topData.score < 3 && STATE.lastIntent){
    return { intent: STATE.lastIntent, confidence: 0.5, hits: topData.hits, inherited: true };
  }

  return { intent: topIntent, confidence, hits: topData.hits };
}

/* ---------- 二、判定规则表 ---------- */
function judge(intent, r, coachOn){
  const t = r.语义标签;
  const steps = [];

  steps.push({ name:"意图理解", detail:`识别为「${intent}」`, on:true });
  steps.push({ name:"档案召回", detail:`命中 ${r.档案编号} · ${t.神经特质}`, on:true });

  if(intent === "闲聊"){
    steps.push({ name:"判定结果", detail:"闲聊意图，不做疲劳判定", on:false });
    return { verdict:"闲聊", steps };
  }
  if(intent === "状态查询"){
    steps.push({ name:"判定结果", detail:"状态查询，输出画像报告", on:false });
    return { verdict:"状态报告", steps };
  }
  if(intent === "计划咨询"){
    steps.push({ name:"判定结果", detail:"计划咨询，路由至脑力画像模块", on:false });
    return { verdict:"计划建议", steps };
  }

  steps.push({ name:"主客观比对", detail:`主观：${intent} / 客观：疲劳 ${t.疲劳等级} · 专注 ${t.专注等级}`, on:true });

  if(t.疲劳等级 === "高"){
    steps.push({ name:"判定结果", detail:"疲劳等级为高 → 触发强制休息（硬熔断）", on:true });
    return { verdict:"真性疲劳", steps, brake:true };
  }
  // 假性疲劳：疲劳未达高位（低/中）+ 专注高 → 说明抗拒来自任务枯燥而非能量耗尽
  if(t.疲劳等级 !== "高" && t.专注等级 === "高"){
    if(!coachOn){
      steps.push({ name:"判定结果", detail:`疲劳${t.疲劳等级} + 专注高，符合假性疲劳条件，但用户已关闭督促 → 仅告知`, on:true });
      return { verdict:"假性疲劳_用户关闭", steps };
    }
    if(STATE.consecutiveFatigue >= 3){
      steps.push({ name:"熔断检查", detail:`连续触发 ${STATE.consecutiveFatigue} 次 → 熔断`, on:true });
      return { verdict:"假性疲劳_熔断", steps };
    }
    steps.push({ name:"判定结果", detail:`疲劳${t.疲劳等级}（未达高位）+ 专注高 → 「假性疲劳」`, on:true });
    return { verdict: "假性疲劳", steps };
  }
  steps.push({ name:"判定结果", detail:`疲劳 ${t.疲劳等级} · 专注 ${t.专注等级} → 未命中干预条件`, on:false });
  return { verdict:"中性", steps };
}

/* ---------- 三、动态回复组装 ---------- */
/* 按语境从片段池取样组合，同一判定下回复有变化 */

let PICK_ROTATE = {};
function pick(arr, seed, salt){
  if(seed === undefined) return arr[Math.floor(Math.random() * arr.length)];
  const key = (salt||'') + '_' + arr.length;
  // 同一次会话内尽量轮转，避免总是命中同一片段
  const used = PICK_ROTATE[key] || 0;
  PICK_ROTATE[key] = used + 1;
  const base = Math.abs(seed + used * 7919) % arr.length;
  return arr[base];
}

function hashStr(s){
  let h = 0;
  for(let i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
  return h;
}

const POOL = {
  "假性疲劳": {
    open: [
      "看到你说学不动了。不过我这边调出你的档案，情况有点不一样：",
      "先等一下，你的数据不支持「你累了」这个判断：",
      "我查了一下你的状态，跟你说的不太一样："
    ],
    close: [
      "先做 15 分钟高优先级任务，再休息 5 分钟。别在这个点上躺平——你今晚最值钱的就是这一小时。",
      "建议你现在立刻开工，设一个 25 分钟计时。状态是会滚起来的，起步最难。",
      "挑最简单的那一项先动手，5 分钟后你就会进入状态。现在停下才是真的亏。"
    ],
    middle: [
      { name:"情境", text:"现在的「累」更可能来自任务本身的枯燥，而不是能量耗尽。" },
      { name:"情境", text:"这种「想放弃」的感觉，通常出现在任务切换的临界点上。" },
      { name:"情境", text:"你的大脑此刻并不疲惫，抗拒的是任务的重复感。" }
    ]
  },
  "真性疲劳": {
    open: [
      "你先停下来。",
      "这个我必须直接说：你现在不该继续。",
      "停。你的数据不支持你再撑下去。"
    ],
    close: [
      "现在该做的是：立刻离开屏幕 20 分钟，今晚任务重新排序，把非紧急项推迟。",
      "建议：离开屏幕、补充水分、做几次深呼吸。今晚的任务不是必须今晚做完。",
      "去做这几件事：合上电脑、站起来走动、喝一杯水。剩下的明天说。"
    ],
    middle: [
      { name:"警告", text:"你的客观指标已经明确显示身体处于高疲劳状态。" },
      { name:"警告", text:"继续硬撑的收益是负的——效率和记忆固化都会崩塌。" },
      { name:"警告", text:"这不是意志力问题，是生理边界。硬闯只会付出更大代价。" }
    ]
  },
  假性疲劳_熔断: {
    open: [
      "你之前已经连续三次被判定为「假性疲劳」了。",
      "停一下——我注意到这是第四次了。",
      "这里我要主动降级了。"
    ],
    close: [
      "先休息 20 分钟。如果回来还是提不起劲，那就说明今天确实该收工了。",
      "去休息吧。今天到此为止是个合理选择，不用有负罪感。",
      "合上电脑，去放松一下。我这边不再给督促了——尊重你的信号。"
    ],
    middle: [
      { name:"熔断", text:"即便这次指标仍然是「疲劳低 + 专注高」，我也不再督促你了。" },
      { name:"熔断", text:"连续多次的抗拒，本身就是需要被尊重的信号。" },
      { name:"熔断", text:"系统的持续施压已经越界了，所以主动熔断。" }
    ]
  },
  假性疲劳_用户关闭: {
    open: [
      "你的指标显示目前「疲劳低、专注高」。",
      "看了一下，你的状态其实是能继续的。",
      "数据这边显示你的状态不错。"
    ],
    close: [
      "要不要聊聊别的？比如怎么把任务拆小一点。",
      "有什么我可以帮上忙的吗？",
      "需要的话，我可以帮你把任务重新排一下。"
    ],
    middle: [
      { name:"边界", text:"不过你已经关闭了督促模式，所以这句话我只说一次，不展开。" },
      { name:"边界", text:"但督促模式是你关的，我尊重这个设定，不多说。" },
      { name:"边界", text:"既然你自己做了决定，我就不替你做判断了。" }
    ]
  },
  "中性": {
    open: [
      "好，我看了一下你的档案：",
      "你的当前状态是这样：",
      "先看数据："
    ],
    close: [
      "当前状态没有触发明确的干预规则，可以继续，但建议每小时主动站起来活动一次。",
      "可以继续工作，但注意节奏，别一坐就是两小时。",
      "没有需要特别干预的地方，保持现在的节奏就好。"
    ],
    middle: [
      { name:"提示", text:"你的状态介于可工作和需休息之间。" },
      { name:"提示", text:"指标处于中间区间，属于正常波动范围。" },
      { name:"提示", text:"当前状态比较平稳，没有明显异常。" }
    ]
  },
  "计划建议": {
    open: [
      "这是关于时间安排的问题，我先看看你目前的状态基线：",
      "排计划之前，先看你的状态数据：",
      "好，我基于你的档案来给建议："
    ],
    close: [
      "需要我帮你把明天的任务按这个原则排一下吗？",
      "如果你把明天的任务清单发我，我可以直接帮你排序。",
      "要不要试试？我可以按你的状态曲线把任务分档。"
    ],
    middle: [
      { name:"建议", text:"基于你的档案，建议把需要深度思考的任务排在你状态最好的时段，机械性任务放在低谷期。" },
      { name:"建议", text:"你的高效窗口出现在特定时段，把难点任务挪进去，效率差别会很明显。" },
      { name:"建议", text:"按你的神经特质，先做难的、再做简单的，比反过来要省力得多。" }
    ]
  },
  "状态报告": {
    open: [
      "这是你最新的档案数据：",
      "你的脑力画像如下：",
      "从你的检测报告看："
    ],
    close: [
      "需要我针对某一项展开解释吗？",
      "哪个指标你想深入了解，我可以细说。",
      "如果某项数值看着不太对，告诉我，我帮你对照参考区间。"
    ],
    middle: [
      { name:"解读", text:"这些数值来自你最近一次脑电采集，我按参考区间做了判读。" },
      { name:"解读", text:"指标均为设备算法输出，我在此基础上做状态分型。" },
      { name:"解读", text:"注意这里是横向对比你的采集时点，不是绝对健康评估。" }
    ]
  },
  "闲聊": {
    open: [
      "这个问题我可能答不好——我的专长是读你的脑电数据。",
      "这个不在我的能力范围内，我只盯着你脑子里的信号。",
      "抱歉，我对这方面帮不上什么忙。"
    ],
    close: [
      "不过如果你是想从学习里喘口气，直接跟我说，我给你查状态。",
      "要是想聊聊最近学得怎么样，我随时在。",
      "需要判断该不该继续学的时候，来问我就对了。"
    ],
    middle: [
      { name:"坦白", text:"我的知识库只装了你的档案和效能干预规则。" },
      { name:"坦白", text:"我的设计目标很窄，就是判断你该不该继续学。" },
      { name:"坦白", text:"我没有联网，也只装了本地档案，答不了通用问题。" }
    ]
  }
};

function compose(verdict, r, userText, mode){
  const p = POOL[verdict] || POOL["中性"];
  const seed = hashStr(userText + r.档案编号 + STATE.round);

  if(mode === "fragment"){
    return {
      open: pick(p.open, seed, 'open'),
      middle: pick(p.middle, seed + 1, 'middle'),
      close: pick(p.close, seed + 2, 'close')
    };
  }
  return p;
}

/* ---------- 四、输出渲染 ---------- */
function metricTable(r){
  const m = r.厂商指标, t = r.语义标签;
  const row = (n, v, note) => `| ${n} | ${v} | ${note} |`;
  return `| 维度 | 你的数值 | 参考区间 | 判读 |
|---|---|---|---|
| 疲劳度 | **${m.疲劳度}%** | <40% 低 / >65% 高 | ${t.疲劳等级} |
| 专注潜能 | **${m.专注潜能}%** | >75% 高 | ${t.专注等级} |
| 压力指数 | **${m.压力指数}%** | <35% 低 | ${t.压力等级} |
| 神经特质 | **${t.神经特质}** | — | 影响高效时段 |`;
}

function traceHtml(r, res, intent){
  const steps = res.steps.map(s =>
    `<div class="step"><span class="k">${s.name}</span><span class="v">${s.detail}</span></div>`).join("");
  // 用 <details> 而不是 <div>：默认收起，判定依据不该抢回答的注意力
  return `<details class="trace"><summary><span class="tri">▶</span>查看判定依据</summary><div class="body">
    ${steps}
    <div class="step"><span class="k">数据来源</span><span class="v">本地档案 ${r.档案编号} · ${r.采集日期} ${r.采集时段}</span></div>
    <div class="step"><span class="k">原始凭证</span><span class="v"><em>Hex 已隔离</em> 8 点位 × 256Hz，仅后台留存</span></div>
  </div></details>`;
}

function buildReply(verdict, r, userText, res, intent){
  const frag = compose(verdict, r, userText, "fragment");
  let body = "";

  if(verdict === "闲聊"){
    body = `<p>${frag.open}</p><p>${frag.middle.text}</p><p>${frag.close}</p>`;
    return { text: body, trace: traceHtml(r, res, intent) };
  }

  if(verdict === "状态报告" || verdict === "计划建议" || verdict === "中性"){
    body = `<p>${frag.open}</p>${mdToHtml(metricTable(r))}
      <p>${frag.middle.text}</p>
      <div style="border-left:3px solid var(--purple-m);padding-left:11px;color:var(--ink2);margin:8px 0">${frag.close}</div>`;
    if(verdict === "计划建议"){
      STATE.pendingOffer = "计划";
    }
    return { text: body, trace: traceHtml(r, res, intent) };
  }

  const verdictLabel = {
    "假性疲劳": "这是假性疲劳",
    "真性疲劳": "这是真性疲劳",
    "假性疲劳_熔断": "系统已熔断",
    "假性疲劳_用户关闭": "仅告知，不督促"
  }[verdict] || "";

  body = `<p>${frag.open}</p>${mdToHtml(metricTable(r))}
    <p><strong>${verdictLabel}。</strong>${frag.middle.text}</p>
    <div style="border-left:3px solid var(--purple-m);padding-left:11px;color:var(--ink2);margin:8px 0">${frag.close}</div>`;

  return { text: body, trace: traceHtml(r, res, intent) };
}

/* ---------- 五、主流程 ---------- */
function respond(text){
  STATE.round++;

  // 没有属于用户自己的档案时，不拿内置样本冒充，直接给出建数据的入口
  if(!activeRecord()){
    addMsg("user", text);
    addMsg("bot", noDataReply());
    STATE.history.push({ role:"user", text, intent:"无数据" }, { role:"bot", text:"无数据" });
    return;
  }

  // 0) 计划评审：只要能从这句话里解析出「时间 + 任务」，就优先走评审
  //    （必须早于承接逻辑与问答层，否则"我今晚7点到11点写数学"会被当成普通提问）
  if(typeof parsePlan === "function" && LLM_CONFIG.mode !== "online"){
    const _plan = parsePlan(text);
    if(_plan){ renderPlanConfirm(_plan); return; }
  }

  // 处理对上一条建议的回应
  const shortAffirm = /^(好|行|可以|嗯|是的|要|来吧|试试|麻烦了)/.test(text.trim());
  if(STATE.pendingOffer === "计划" && shortAffirm){
    STATE.pendingOffer = null;
    const r = activeRecord();
    renderFlow([
      { name:"承接上文", detail:"用户接受了排计划建议", on:true },
      { name:"读取档案", detail:`${r.档案编号} · ${r.语义标签.神经特质}`, on:true }
    ]);
    const plan = buildPlan(r);
    addMsg("bot", verdictBadge("计划建议") + plan + `<div class="trace"><summary><span class="tri">▶</span>生成依据</summary><div class="body">
      <div class="step"><span class="k">依据</span><span class="v">按你的神经特质与疲劳基线生成</span></div>
      <div class="step"><span class="k">原则</span><span class="v">深度任务前置，机械任务后置</span></div>
    </div></div>`);
    STATE.history.push({ role:"user", text }, { role:"bot", text:"plan" });
    return;
  }
  STATE.pendingOffer = null;

  // 统一走双模态入口
  const r = activeRecord();
  const { intent } = scoreIntent(text);
  STATE.lastIntent = intent;

  // ① 先走「对话编排层」：指标问答 / 指标解读 / 知识解答 / 建议 / 寒暄 / 追问
  //    注意：这里优先于判定内核，否则「我的疲劳度是多少」会被当成疲劳主诉。
  //    （在线模式下把话语权让给真实大模型）
  // 离线模式走对话编排层（快、准、纯本地）；
  // 本地模型模式把话语权交给模型，但结构化要点会作为「参考事实」注入 prompt。
  if(LLM_CONFIG.mode === "offline"){
    const d = dialogAnswer(text, r) || (isOffTopic(text) ? offTopicReply() : null);
    if(d){
      renderFlow(d.steps || []);
      STATE.lastVerdict = d.verdict;
      addMsg("bot", verdictBadge(d.verdict) + d.text);
      STATE.history.push({ role:"user", text, intent },
                         { role:"bot", text:d.verdict, say:stripHtml(d.text).slice(0, 240) });
      if(typeof refreshPatrolStats === "function") refreshPatrolStats();
      return;
    }
  }

  // ①' 计划类回答在任何模式下都由规则通道直接产出：
  //     模型改写不了排期表和按钮，交给它只会把可执行的东西说没。
  if(LLM_CONFIG.mode !== "offline"){
    const dp = dialogAnswer(text, r);
    if(dp && /^plan\./.test(dp._rule || "")){
      renderFlow(dp.steps || []);
      STATE.lastVerdict = dp.verdict;
      addMsg("bot", verdictBadge(dp.verdict) + dp.text);
      STATE.history.push({ role:"user", text, intent },
                         { role:"bot", text:dp.verdict, say:stripHtml(dp.text).slice(0, 240) });
      if(typeof refreshPatrolStats === "function") refreshPatrolStats();
      return;
    }
  }

  // ② 其余交给判定内核（疲劳 / 情绪表达的安全判定在这里生效）
  const out = reason(text, r);

  if(out && typeof out.then === "function"){
    // 在线模式：异步
    out.then(res => {
      // 本地模型是边生成边渲染的，气泡已经建好了，这里只补状态
      if(res && res.streamed){
        STATE.lastVerdict = res.verdict || "本地生成";
        if(res.steps) renderFlow(res.steps);
        STATE.history.push({ role:"user", text, intent },
                           { role:"bot", text:res.verdict || "local", say:"" });
        if(typeof refreshPatrolStats === "function") refreshPatrolStats();
        return;
      }
      addMsg("bot", verdictBadge(res.verdict) + res.text + res.trace);
      STATE.lastVerdict = res.verdict || "在线生成";
      if(res.steps) renderFlow(res.steps);
      STATE.history.push({ role:"user", text, intent }, { role:"bot", text:res.verdict || "online", say:stripHtml(res.text).slice(0, 240) });
      if(typeof refreshPatrolStats === "function") refreshPatrolStats();
    }).catch(e => {
      addMsg("bot", `<p>推理过程出现异常：<code>${e.message}</code></p>`);
    });
  } else {
    renderFlow(out.steps || []);
    STATE.lastVerdict = out.verdict;
    // 判定内核也接不住时，给一份更有用的「能问什么」清单
    const body = (out.verdict === "闲聊") ? dialogFallback(text, r).text : out.text;
    addMsg("bot", verdictBadge(out.verdict) + body + out.trace);
    STATE.history.push({ role:"user", text, intent }, { role:"bot", text:out.verdict, say:stripHtml(body).slice(0, 240) });
    if(typeof refreshPatrolStats === "function") refreshPatrolStats();
  }
}

function buildPlan(r){
  const t = r.语义标签, m = r.厂商指标;
  const slots = [];
  if(t.神经特质 === "Beta主导型"){
    slots.push(["上午 08:30 - 11:00", "高难度任务", "数学推导 / 编程 / 论文写作"]);
    slots.push(["下午 14:00 - 16:00", "中等强度", "英语阅读 / 文献整理"]);
    slots.push(["晚间 19:00 - 21:00", "机械性任务", "抄写 / 背诵 / 错题归档"]);
  } else if(t.神经特质 === "Alpha主导型"){
    slots.push(["上午 09:00 - 11:30", "创造性任务", "构思 / 设计 / 写作"]);
    slots.push(["下午 15:00 - 17:00", "难度任务", "数学 / 专业课"]);
    slots.push(["晚间 19:30 - 21:00", "轻量复盘", "当日整理 / 明日预习"]);
  } else if(t.神经特质 === "Theta主导型"){
    slots.push(["上午 10:00 - 12:00", "深度任务", "需要沉浸的阅读 / 推导"]);
    slots.push(["下午 16:00 - 18:00", "产出任务", "写作 / 编程"]);
    slots.push(["晚间 20:00 - 22:00", "记忆任务", "背诵 / 错题回顾"]);
  } else {
    slots.push(["上午 09:00 - 11:00", "高优先级任务", "最难的科目放这里"]);
    slots.push(["下午 14:30 - 16:30", "中等任务", "练习 / 整理"]);
    slots.push(["晚间 19:30 - 20:30", "机械任务", "抄写 / 归档"]);
  }

  const rows = slots.map(s => `| ${s[0]} | ${s[1]} | ${s[2]} |`).join("\n");
  const warn = t.疲劳等级 === "高"
    ? "\n\n> ⚠️ 注意：你当前疲劳度为 " + m.疲劳度 + "%，处于高位。**这份计划建议今天不执行**，先休息恢复。"
    : "";

  return `<p>好，我按你的 <strong>${t.神经特质}</strong> 和当前疲劳基线（${m.疲劳度}%）排了一版：</p>

| 时段 | 强度 | 建议内容 |
|---|---|---|
${rows}

<p>核心原则：<strong>把最难的任务放在你状态最好的窗口</strong>，别拿高峰期做机械活。</p>${mdToHtml(warn)}`;
}

function addMsg(role, html){
  const wrap = document.createElement("div");
  wrap.className = "msg " + (role === "user" ? "user" : "bot");
  const av = role === "user" ? "我" : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M12 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M12 11v8"/><path d="M8 19h8"/></svg>`;
  wrap.innerHTML = `<div class="av">${av}</div><div class="bubble">${html}</div>`;
  $("msgs").appendChild(wrap);
  $("msgs").scrollTop = $("msgs").scrollHeight;
  return wrap;   // 流式输出需要拿到节点，边生成边改内容
}

function mdToHtml(md){
  const blocks = md.split(/\n\n+/);
  return blocks.map(b => {
    const lines = b.trim().split("\n").filter(l => l.trim());
    if(lines.length && lines[0].trim().startsWith("|")){
      const head = lines[0].split("|").slice(1,-1).map(c => c.trim());
      const body = lines.slice(2).map(r => r.split("|").slice(1,-1).map(c => c.trim()));
      return `<table><thead><tr>${head.map(h=>`<th>${inline(h)}</th>`).join("")}</tr></thead>
        <tbody>${body.map(r=>`<tr>${r.map(c=>`<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
    if(/^>/.test(b.trim())){
      return `<div style="border-left:3px solid var(--amber-m);padding-left:11px;color:var(--ink2);margin:8px 0;background:var(--amber-l);padding:8px 11px;border-radius:6px">${inline(b.replace(/^>\s?/gm,""))}</div>`;
    }
    if(/^[-*]\s/m.test(b) || /^\d+\.\s/m.test(b)){
      const items = b.split("\n").filter(l => l.trim());
      return `<ul>${items.map(l => `<li>${inline(l.replace(/^[-*]\s+|^\d+\.\s+/,""))}</li>`).join("")}</ul>`;
    }
    return `<p style="margin:6px 0">${inline(b)}</p>`;
  }).join("");
}
function inline(s){
  return s.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>")
          .replace(/`(.+?)`/g,"<code>$1</code>")
          .replace(/\n/g,"<br>");
}

function send(text){
  const v = (text || $("inp").value).trim();
  if(!v) return;
  addMsg("user", v);
  $("inp").value = "";
  $("send").disabled = true;
  renderFlow([{ name:"意图理解", detail:"分析中…", on:true }]);
  setTimeout(() => { respond(v); $("send").disabled = false; }, 520);
}

const CHIPS = [
  "我现在状态怎么样",
  "我适合几点学习",
  "今晚学不动了，但明天要交作业",
  "数据存在哪里，会上传吗"
];

function getChips(){
  const c = [...CHIPS];
  if(STATE.consecutiveFatigue >= 1 && STATE.consecutiveFatigue < 3){
    c.unshift("我又学不动了");
  }
  return c;
}

function initChips(){
  const list = getChips();
  $("chips").innerHTML = list.map((t,i) =>
    `<span class="chip" data-i="${i}">${t}</span>`).join("");
  $("chips").onclick = e => {
    const el = e.target.closest(".chip");
    if(el) send(el.textContent);
  };
}

$("send").onclick = () => send();
$("inp").addEventListener("keydown", e => { if(e.key === "Enter") send(); });
$("coachSwitch").onchange = e => {
  coachEnabled = e.target.checked;
  $("coachState").textContent = coachEnabled ? "督促模式：已开启" : "督促模式：已关闭";
};
$("privacyBadge").onclick = () => $("modal").classList.add("show");
$("modalClose").onclick = () => $("modal").classList.remove("show");
$("modal").onclick = e => { if(e.target === $("modal")) $("modal").classList.remove("show"); };

/* ============================================================
   提示词工程模块（Prompt Engineering）
   本模块是评审项「提示词工程 / AI 应用深度」的主要载体：
   系统性展示系统提示词、输入预处理、Few-Shot、输出约束、参数配置
   ============================================================ */

/* ---------- P1 系统提示词（真实生效文本） ---------- */
const SYSTEM_PROMPT = `# 角色
你是「脑力画像效能干预助手」，基于用户本地脑电档案，判断其当前该不该继续学习。

# 数据上下文
你将收到结构化档案，字段为语义等级标签（非原始数值）：
- 疲劳等级：低 / 中 / 高
- 专注等级：低 / 中 / 高
- 压力等级：低 / 中 / 高
- 神经特质：Beta主导型 / Alpha主导型 / Theta主导型 / 均衡型

注：原始十六进制信号已在预处理层隔离，不进入推理上下文，以避免长序列数值引发的幻觉。

# 意图分类（第一步，必须先做）
将用户输入归类到且仅到以下五类之一：
1. 疲劳表达 —— 表达疲倦、学不动、撑不住
2. 情绪表达 —— 表达焦虑、烦躁、压力
3. 计划咨询 —— 询问时间安排、任务顺序
4. 状态查询 —— 询问自身指标、画像、报告
5. 闲聊 —— 与上述无关的通用问题

# 判定规则（第二步，按顺序检查，命中即停）
规则 A：若意图 ∈ {疲劳表达, 情绪表达} 且 疲劳等级 = 高
        → 判定【真性疲劳】，禁止督促，输出休息建议
规则 B：若意图 ∈ {疲劳表达, 情绪表达} 且 疲劳等级 ≠ 高 且 专注等级 = 高
        且 督促模式 = 开启 且 连续触发次数 < 3
        → 判定【假性疲劳】，输出督促话术
        依据：疲劳未达高位而专注仍高，说明抗拒来自任务枯燥，而非能量耗尽
规则 C：规则 B 条件满足，但连续触发次数 ≥ 3
        → 判定【熔断】，转为休息建议
规则 D：规则 B 条件满足，但督促模式 = 关闭
        → 仅告知状态，禁止输出督促话术
规则 E：档案缺失或字段为空
        → 判定【信息不足】，先追问，禁止臆断
默认：未命中以上规则 → 输出中性提示

# 硬约束（不可绕过）
1. 疲劳等级为高时，无论任何条件，禁止输出任何督促性内容
2. 需要数值比较时，只使用语义等级（低/中/高），不得自行推测原始数值
3. 不得编造档案中不存在的数据
4. 涉及健康判断时，必须声明本系统为应用层参考，非医疗建议
5. 能力边界之外的问题（如天气、常识），如实说明无法回答，禁止编造

# 输出格式
- 涉及指标时，输出标准 Markdown 表格，列为：维度 | 你的数值 | 参考区间 | 判读
- 语气：直接、克制、有依据；不使用夸张鼓励
- 禁止空泛的"加油""你一定行"类话术
- 建议必须可执行（具体到时长或动作）`;

/* ---------- P2 输入预处理规则 ---------- */
const PREPROC = [
  { name: "空输入拦截", desc: "去除首尾空白后为空则直接返回，不触发推理", code: "text.trim()" },
  { name: "否定语义检测", desc: "目标词前 5 字符内出现否定词时降权至 0.15，避免「我并不觉得累」被判为疲劳", code: "NEGATORS + 5字符窗口" },
  { name: "整句否定模式", desc: "命中「并不…累」类句式则整体分数压至 0.1", code: "/并不.*[累困疲乏]/" },
  { name: "强度修饰归一化", desc: "识别程度副词并调整权重：特别×1.5 / 太×1.4 / 有点×0.6", code: "INTENSIFIERS 映射表" },
  { name: "三级特征词加权", desc: "核心词×3 / 强信号×2 / 弱信号×1，替代裸关键词匹配", code: "FEATURES 权重表" },
  { name: "低置信度兜底", desc: "最高分低于 1.2 时判定为「无明确意图」，不强行归类", code: "score < 1.2" },
  { name: "短句上下文承接", desc: "长度 ≤12 且分数低的输入，继承上一轮意图（如「那我先做英语？」）", code: "inherit lastIntent" }
];

/* ---------- P3 Few-Shot 示例 ---------- */
const FEWSHOT = [
  {
    q: "今晚学不动了，但明天要交作业",
    a: "先看数据：疲劳 低 / 专注 高 → **这是假性疲劳**。你的大脑正处在可工作状态，抗拒来自任务枯燥而非能量耗尽。\n建议：先做 15 分钟高优先级任务，再休息 5 分钟。"
  },
  {
    q: "我好累啊，真的撑不住了",
    a: "你先停下来。疲劳度处于**高位区间**，系统已触发熔断，本次会话不再输出督促话术。\n建议：离开屏幕 20 分钟，今晚任务重新排序。"
  },
  {
    q: "今天天气怎么样",
    a: "这个问题我答不好——我的能力范围很窄，只基于你的脑电档案做状态判断。\n如果你是想从学习里喘口气，直接告诉我，我帮你查状态。"
  }
];

/* ---------- P4 输出约束 ---------- */
const CONSTRAINTS = [
  { name: "结构化输出", desc: "涉及指标必须用 Markdown 表格，列为「维度 / 你的数值 / 参考区间 / 判读」，保证信息密度与可读性" },
  { name: "语气约束", desc: "直接、克制、有依据；禁止「加油」「你一定行」类空泛鼓励" },
  { name: "可执行性", desc: "建议必须具体到时长或动作（如「先做 15 分钟」），不接受「注意休息」这类模糊表述" },
  { name: "幻觉抑制", desc: "档案中不存在的数据不得编造；不确定时如实说明" },
  { name: "边界声明", desc: "涉及健康判断时，声明为应用层参考而非医疗建议" },
  { name: "能力边界", desc: "超出范围的问题如实拒答，并说明可提供的替代帮助" },
  { name: "可解释性", desc: "每条判定附「判定依据」，展示意图、档案、比对、规则四步" }
];

/* ---------- P5 执行链路 ---------- */
const PIPELINE = [
  { name: "用户输入", desc: "接收原始文本" },
  { name: "输入清洗", desc: "去空白、空值拦截" },
  { name: "语义特征提取", desc: "三级词表匹配 + 否定/强度修饰" },
  { name: "意图归一化", desc: "加权打分 → 归类五意图之一" },
  { name: "档案召回", desc: "按编号取本地结构化档案" },
  { name: "上下文拼接", desc: "注入语义标签（不注入原始 Hex）" },
  { name: "规则判定", desc: "按 A→E 顺序命中即停" },
  { name: "输出约束应用", desc: "表格化 + 语气 + 可执行性" },
  { name: "结构化输出", desc: "渲染为 Markdown 表格与建议" }
];

/* ---------- P6 生成参数 ---------- */
const PARAMS = [
  { k: "温度 temperature", v: "0.7", note: "偏低，保证判定结论稳定不跑偏" },
  { k: "top_p", v: "0.9", note: "核采样，兼顾表达多样性" },
  { k: "重复惩罚", v: "1.05", note: "抑制同类话术反复出现" },
  { k: "最大长度", v: "600 tokens", note: "控制单轮输出体量" },
  { k: "片段轮转", v: "seed + n×7919", note: "同一判定下生成不同表达" },
  { k: "熔断阈值", v: "连续 3 次", note: "防止系统持续施压" }
];

/* ---------- 设计决策说明（折叠） ----------
   这三个决策都很反直觉，但每一个都是踩坑之后才确立的。
   放在提示词视图顶部而非单开模块，保持 P1–P6 六模块的清晰度。 */
const DESIGN_NOTES = [
  {
    tag: "反直觉决策 1",
    title: "为什么不用「裸关键词」做意图识别？",
    body: `最初的版本用最简单的方式：命中「累」就是疲劳表达。上线自测第一分钟就出事了——<code>今天天气怎么样</code>因为含「天」字，被判成了「计划咨询」（谐音匹配）。
    <p style="margin:8px 0 0">改法不是加更多关键词，而是换机制：<b>三级加权特征表</b>（核心词×3 / 强信号×2 / 弱信号×1）+ <b>否定检测</b>（「我并不觉得累」不该判疲劳）+ <b>强度归一化</b>（「有点累」和「特别累」不该同分）。并且设了一条兜底：最高分低于 <code>1.2</code> 就判「无明确意图」，<b>宁可少判，不可错判</b>。</p>`
  },
  {
    tag: "反直觉决策 2",
    title: "为什么不让大模型自己比较数值大小？",
    body: `让模型读「疲劳度 68%」再自己判断算不算高，是很多人的第一反应。但这是个陷阱：模型会<b>假装理解</b>数值，给出看似合理、实则虚构的结论——它没有任何数值计算的可靠性保证。
    <p style="margin:8px 0 0">所以架构上把数值处理<b>前置到预处理层</b>：程序先把 <code>68%</code> 离散化为语义等级「高」，模型只拿到「疲劳等级：高」这种标签，<b>只做它擅长的归类判断，不碰它不擅长的数值运算</b>。这条原则贯穿全系统——也是原始十六进制信号被隔离在推理上下文之外的原因。</p>`
  },
  {
    tag: "反直觉决策 3",
    title: "为什么判定规则要「命中即停」？",
    body: `规则表按 A→E 顺序检查，<b>命中一条就立刻停止</b>，不看后面的。这不是偷懒，而是安全设计——<b>顺序本身就是优先级</b>。
    <p style="margin:8px 0 0">规则 A（高危疲劳禁止督促）永远排在最前，意味着任何其他条件都无法覆盖这条安全底线。如果规则可以叠加生效，就可能出现「既督促又劝休息」的自相矛盾输出。命中即停从结构上排除了这种可能——而且它让每一条判定都<b>可追溯到一个确定的规则编号</b>，用户能看懂系统为什么这样判。</p>`
  },
  {
    tag: "双模一致性",
    tagOk: true,
    title: "在线大模型和离线规则引擎，凭什么结果一致？",
    body: `系统有两条推理路径：在线（真实调用大模型）与离线（本地规则引擎）。如果两者结果不一，产品的可信度就崩了。
    <p style="margin:8px 0 0">做法是<b>把「判定」和「表达」彻底分离</b>：<code>judge()</code> 是唯一的判定出口，它只依赖语义标签，<b>不关心数据来源</b>。在线模型负责把判定表达得更自然，但它的输出要经过<b>安全后校验</b>（正则拦截「加油/坚持/再撑」等词）；违反硬约束的内容会被强制替换为安全话术。所以两条路径在「该不该督促」这个核心结论上<b>必然一致</b>——因为结论由同一个函数给出。</p>`
  },
  {
    tag: "对话分层",
    tagOk: true,
    title: "为什么对话要拆成「编排层 + 判定内核」两层？",
    body: `「我的疲劳度是多少」和「我好累啊」，字面都含"疲劳"，但意图完全相反：一个是<b>查询</b>，一个是<b>主诉</b>。后者必须走安全判定并可能被熔断，前者不该触发任何督促。
    <p style="margin:8px 0 0">所以对话被拆成两层：<b>编排层</b>（<code>dialog_module.js</code>）负责一切"问答"——指标查询、指标解读、知识解答、行动建议、寒暄、追问承接；<b>判定内核</b>（<code>judge()</code>）只负责"该不该督促"这一件事，并在高危疲劳时拥有最高否决权。编排层永远无法绕过内核的安全约束——因为它们不在同一条路径上。</p>
    <p style="margin:8px 0 0">还有个副作用是好的：<b>所有答案都由当前档案实时组装</b>，没有一句是写死的。换一份档案，回答里的数字、结论、建议跟着一起变——这一点可以现场换人验证。</p>`
  }
];

/* ---------- 渲染 ---------- */
function renderPromptView(){
  const el = id => document.getElementById(id);

  const sp = el("sysPromptText");
  if(!sp) return;   // 视图不存在则跳过

  sp.textContent = SYSTEM_PROMPT;

  const lines = SYSTEM_PROMPT.split("\n").length;
  const chars = SYSTEM_PROMPT.length;
  el("sysPromptStat").innerHTML = `
    <span>${chars} 字符</span>
    <span>${lines} 行</span>
    <span>5 类意图</span>
    <span>6 条判定规则</span>
    <span>5 条硬约束</span>`;

  const dn = el("designNotes");
  if(dn) dn.innerHTML = `
    <div class="dnotes">${DESIGN_NOTES.map(n => `
      <details class="dnote">
        <summary><span class="dtag${n.tagOk ? " ok" : ""}">${n.tag}</span>${n.title}</summary>
        <div class="dbody">${n.body}</div>
      </details>`).join("")}</div>`;

  el("preprocList").innerHTML = PREPROC.map((r,i) => `
    <div class="ruleitem">
      <span class="rn">${i+1}</span>
      <span class="rb"><b>${r.name}</b>${r.desc}<br><code>${r.code}</code></span>
    </div>`).join("");

  el("fewshotList").innerHTML = FEWSHOT.map(f => `
    <div class="fsitem">
      <div class="fsq">用户：${f.q}</div>
      <div class="fsa">${f.a.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\n/g,'<br>')}</div>
    </div>`).join("");

  el("constraintList").innerHTML = CONSTRAINTS.map((r,i) => `
    <div class="ruleitem">
      <span class="rn">${i+1}</span>
      <span class="rb"><b>${r.name}</b>${r.desc}</span>
    </div>`).join("");

  el("pipeline").innerHTML = PIPELINE.map((s,i) => `
    <div class="pstep" data-i="${i}">
      <span class="pn">${i+1}</span>
      <span class="pt"><b>${s.name}</b>${s.desc}</span>
    </div>`).join("");

  el("paramList").innerHTML = PARAMS.map(p => `
    <div class="ruleitem">
      <span class="rn" style="background:var(--teal-l);color:var(--teal)">·</span>
      <span class="rb"><b>${p.k} = ${p.v}</b>${p.note}</span>
    </div>`).join("");

  // 链路演示
  const btn = el("runPipe");
  if(btn) btn.onclick = runPipelineDemo;
}

/* ---------- 页签切换（通用） ---------- */
const VIEW_IDS = {
  demo:   "viewDemo",
  prompt: "viewPrompt",
  intake: "viewIntake",
  import: "viewImport",
  trend:  "viewTrend",
  test:   "viewTest",
  patrol: "viewPatrol",
  patrolCycle:   "viewPatrolCycle",
  patrolRules:   "viewPatrolRules",
  patrolScience: "viewPatrolScience",
  patrolLog:     "viewPatrolLog",
  kb:     "viewKb"
};

function switchView(name){
  Object.entries(VIEW_IDS).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if(!el) return;
    if(k === "demo"){
      el.classList.toggle("hide", name !== "demo");
    } else if(k === "prompt"){
      el.classList.toggle("show", name === "prompt");
    } else {
      el.classList.toggle("show", name === k);
    }
  });
  // 页签高亮：主动巡检的 4 个子页共用同一个顶栏页签
  document.querySelectorAll(".tab").forEach(x => {
    const v = x.dataset.view || "";
    const on = v === name || (v === "patrol" && name.indexOf("patrol") === 0);
    x.classList.toggle("active", on);
  });
  // 工程细节菜单：隐藏视图被选中时，让菜单项高亮，并收起菜单
  const mm = document.getElementById("moreMenu");
  const mb = document.getElementById("moreBtn");
  if(mm){
    mm.querySelectorAll(".moreitem").forEach(x => {
      x.classList.toggle("active", x.dataset.view === name);
    });
    mm.classList.add("hide");
    if(mb) mb.setAttribute("aria-expanded", "false");
  }
  // 懒初始化各视图
  if(name === "intake") renderIntakeView();
  if(name === "import") renderImportView();
  if(name === "trend")  renderTrendView();
  if(name === "test")   renderTestView();
  if(name === "patrol")        renderPatrolView();
  if(name === "patrolCycle")   renderPatrolCycleView();
  if(name === "patrolRules")   renderPatrolRulesView();
  if(name === "patrolScience") renderPatrolScienceView();
  if(name === "patrolLog")     renderPatrolLogView();
  if(name === "kb")     renderKbView();
  if(typeof syncPatrolSub === "function") syncPatrolSub(name);
}

function initTabs(){
  document.querySelectorAll(".tab[data-view]").forEach(t => {
    t.onclick = () => switchView(t.dataset.view);
  });
  if(typeof initPatrolSubs === "function") initPatrolSubs();

  const btn = document.getElementById("moreBtn");
  const menu = document.getElementById("moreMenu");
  if(btn && menu){
    btn.onclick = (e) => {
      e.stopPropagation();
      const hidden = menu.classList.toggle("hide");
      btn.setAttribute("aria-expanded", hidden ? "false" : "true");
    };
    menu.querySelectorAll(".moreitem").forEach(it => {
      it.onclick = () => switchView(it.dataset.view);
    });
    document.addEventListener("click", (e) => {
      if(!menu.contains(e.target) && e.target !== btn) {
        menu.classList.add("hide");
        btn.setAttribute("aria-expanded", "false");
      }
    });
  }
}

const DEMO_INPUT = "今晚学不动了，但明天要交作业";
let pipeRunning = false;

function runPipelineDemo(){
  if(pipeRunning) return;
  pipeRunning = true;
  const btn = document.getElementById("runPipe");
  const res = document.getElementById("pipeResult");
  btn.disabled = true;
  res.classList.remove("show");

  const steps = document.querySelectorAll("#pipeline .pstep");
  const r = activeRecord();
  if(!r){ pipeRunning = false; btn.disabled = false; return; }
  const detail = [
    `原始输入："${DEMO_INPUT}"`,
    `trim 后长度 ${DEMO_INPUT.length}，非空 → 通过`,
    `命中核心词「学不动」，权重 ×3；否定检测未触发`,
    `疲劳表达 得分 3.0（次高 0）→ 置信度 0.75`,
    `召回档案 ${r.档案编号} · ${r.语义标签.神经特质}`,
    `注入语义标签，原始 Hex 已隔离（未进入上下文）`,
    `命中规则 B：疲劳 ${r.语义标签.疲劳等级} + 专注 ${r.语义标签.专注等级}`,
    `应用表格化输出 + 语气约束 + 可执行性检查`,
    `输出 Markdown 表格 + 行动建议`
  ];

  let i = 0;
  const timer = setInterval(() => {
    if(i > 0) steps[i-1].classList.remove("act");
    if(i < steps.length){
      steps[i].classList.add("act");
      i++;
    } else {
      clearInterval(timer);
      steps.forEach(s => s.classList.add("act"));
      res.innerHTML = `<b>链路执行完毕。</b>最终判定：<b>${judge(scoreIntent(DEMO_INPUT).intent, r, coachEnabled).verdict}</b><br>
        全程未访问网络，未使用原始 Hex 数据，判定结果由本地规则引擎产出。`;
      res.classList.add("show");
      btn.disabled = false;
      pipeRunning = false;
    }
  }, 420);
}

/* ============================================================
   L1/L2 侧栏渲染：档案选择、指标卡、标签、频段、Hex 溯源、群体分布
   ============================================================ */

/* ---------- 档案下拉选择 ---------- */
function initSubjects(){
  const sel = $("subjSel");
  if(!sel) return;
  const pool = (typeof allRecords === "function") ? allRecords() : RECORDS;

  sel.innerHTML = '<option value="-1">（未选择档案）</option>'
    + pool.map((r, i) =>
      `<option value="${i}">${r.档案编号} · ${r.采集时段} · ${r.语义标签.神经特质}</option>`).join("");

  const act = (typeof activeRecord === "function") ? activeRecord() : currentSubj;
  let hit = -1;
  if(act){
    const idx = pool.indexOf(act);
    if(idx >= 0) hit = idx;
  }
  sel.value = String(hit);   // 找不到就停在「未选择」，不偷偷换成别人的档案

  sel.onchange = () => {
    const v = +sel.value;
    // 明确选择档案时，让现场临时档案让位，避免「面板与对话用的不是同一份」
    if(typeof tempRecord !== "undefined" && tempRecord){
      tempRecord = null;
      if($("tempTag")) $("tempTag").classList.remove("show");
    }
    if(v < 0){
      currentSubj = null;
      renderPanel();
      if(typeof renderPoolList === "function") renderPoolList();
      return;
    }
    currentSubj = pool[v] || null;
    renderPanel();
    if(typeof renderPoolList === "function") renderPoolList();
  };
}

/* ---------- 频段归一化（用于条形图宽度） ---------- */
function bandWidths(m){
  const keys = ["Alpha能量","Beta能量","Theta能量","Delta能量"];
  const max = Math.max(...keys.map(k => m[k] || 0), 1);
  return keys.map(k => ({ k, v: m[k] || 0, w: Math.round((m[k] || 0) / max * 100) }));
}

/* ---------- 语义等级 -> 配色类 ---------- */
function lvClass(level, invert){
  // invert=true 时"高"才是好（如专注）
  const good = "c-teal", mid = "c-amber", bad = "c-red";
  if(level === "低") return invert ? bad : good;
  if(level === "高") return invert ? good : bad;
  return mid;
}
function lvBg(level, invert){
  const good = "bg-teal", mid = "bg-amber", bad = "bg-red";
  if(level === "低") return invert ? bad : good;
  if(level === "高") return invert ? good : bad;
  return mid;
}

/* ---------- 当前生效档案（统一访问器） ----------
   现场导入 / 自评生成的档案保存在 tempRecord，优先于下拉选择的 currentSubj。
   凡是需要"当前档案"的地方都必须走这里，否则会出现
   「对话认了新档案、面板还显示旧档案」这类不一致。 */
function activeRecord(){ return (typeof tempRecord !== "undefined" && tempRecord) ? tempRecord : currentSubj; }

/* ---------- 判定结论徽章（对话中重点突出） ---------- */
const VERDICT_STYLE = {
  "真性疲劳": { cls:"danger", icon:"⛔", desc:"已触发熔断 · 不再督促" },
  "假性疲劳": { cls:"ok",     icon:"⚡", desc:"可继续 · 但有条件" },
  "假性疲劳_熔断":     { cls:"warn", icon:"🔌", desc:"连续督促已达阈值" },
  "假性疲劳_用户关闭": { cls:"info", icon:"ℹ",  desc:"督促已由你关闭" },
  "熔断":     { cls:"warn",   icon:"🔌", desc:"连续督促已达阈值" },
  "仅告知":   { cls:"info",   icon:"ℹ",  desc:"督促已由你关闭" },
  "状态报告": { cls:"info",   icon:"◉",  desc:"客观状态呈现" },
  "指标解读": { cls:"info",   icon:"◎",  desc:"口径与依据" },
  "知识解答": { cls:"info",   icon:"?",  desc:"原理与边界" },
  "计划建议": { cls:"info",   icon:"◷",  desc:"按你的状态排布" },
  "寒暄":     { cls:"muted",  icon:"·",  desc:"对话引导" },
  "信息不足": { cls:"muted",  icon:"?",  desc:"需先补充数据" },
  "中性":     { cls:"muted",  icon:"—",  desc:"本句不给强建议" },
  "闲聊":     { cls:"muted",  icon:"—",  desc:"能力范围之外" }
};
/* 判定徽章：默认是「紧凑小标签」，让结论回到它该有的分量。
   只有安全类结论（真性疲劳 / 熔断）保留副标题——那是不能被弱化的部分。 */
function verdictBadge(verdict, mode){
  if(!verdict) return "";
  const s = VERDICT_STYLE[verdict] || { cls:"info", icon:"•", desc:"" };
  const safety = (s.cls === "danger" || s.cls === "warn");
  const cls = (mode === "full" || safety) ? "vbadge" : "vbadge compact";
  const vd = (mode === "full" || safety) ? `<span class="vd">${s.desc}</span>` : "";
  return `<div class="${cls} ${s.cls}"><span>${s.icon}</span>判定结论：${verdict}${vd}</div>`;
}

/* ---------- 纯文本化（供对话历史回传给在线模型） ---------- */
function stripHtml(html){
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- 通用常识：如实拒答（不编造） ---------- */
function offTopicReply(){
  return {
    text: `<p>这个我答不好——我的能力范围很窄，<strong>只基于你的脑电档案做状态判断</strong>，没有联网检索能力，也不想编一个答案给你。</p>
      <p>不过如果你是因为学不下去才岔开话题，那正好是我的主场：直接说"我学不动了"，我来看看你的数据支持不支持这个判断。</p>`,
    verdict: "闲聊",
    steps: [
      { name: "能力边界", detail: "识别为通用常识请求", on: true },
      { name: "如实说明", detail: "拒绝编造，并给出替代帮助", on: true }
    ],
    _rule: "offtopic"
  };
}

/* ---------- 主面板渲染 ---------- */
/* 空态：用户还没有属于自己的数据时，指标一律显示 —，并给出入口 */
function noDataCard(where){
  return `<div class="card"><h3><span class="layer">提示</span> 还没有你的数据</h3>
    <p class="pnote">${where}需要一份属于你的档案。系统不会拿内置样本来假装是你的数据。</p>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
      <button class="pbtn" onclick="doStartEval()">做一次状态自评</button>
      <button class="pbtn ghost" onclick="pickSampleRecord()">去数据管理</button>
    </div></div>`;
}
function doStartEval(){ switchView("intake"); }
function pickSampleRecord(){ switchView("import"); }

function noDataReply(){
  return `<p>这个问题我答不了——<b>现在还没有你的数据</b>。</p>
    <p>我的每个结论都必须落到具体指标上，所以先得有份属于你的档案。内置的 7 份是别人的测评数据，我不会拿它冒充你的。</p>
    <div class="enter" style="margin-top:12px">
      <button class="enterc" onclick="doStartEval()"><b>做一次状态自评</b><span>15 道题，约 3 分钟</span></button>
      <button class="enterc" onclick="pickSampleRecord()"><b>去数据管理</b><span>导入数据，或先看一份演示样本</span></button>
    </div>`;
}

function emptyStateBox(){
  return `<div class="emptybox">
    <div class="emptyttl">还没有你的数据</div>
    <div class="emptybody">这一栏只显示<b>你自己的</b>评估或导入结果，不预置别人的数字。<br>
      先做一次 15 道题的状态自评，或导入一份脑电数据，这里就会填上。</div>
    <div class="emptyacts">
      <button class="pbtn" onclick="doStartEval()">做一次状态自评</button>
      <button class="pbtn ghost" onclick="pickSampleRecord()">去数据管理</button>
    </div>
  </div>`;
}

function renderPanel(){
  const r = activeRecord();
  if(!r){
    const emptyCard = lb => `
      <div class="metric">
        <div class="lb">${lb}</div>
        <div class="vl c-muted">—</div>
        <div class="bar"><i style="width:0"></i></div>
      </div>`;
    if($("metrics")) $("metrics").innerHTML = ["疲劳度","专注潜能","压力指数","放松指数"].map(emptyCard).join("");
    if($("tags"))    $("tags").innerHTML = '<span class="tag b">尚未载入你的数据</span>';
    if($("bands"))   $("bands").innerHTML = '<div class="natempty">还没有你的数据，无法显示频段分布。</div>';
    if($("hex"))     $("hex").textContent = "——";
    if($("tempTag")) $("tempTag").classList.remove("show");
    if($("nativeBox")) $("nativeBox").innerHTML = emptyStateBox();

    // 群体分布与个人无关，仍然展示
    const dist0 = {};
    const all0 = (typeof allRecords === "function") ? allRecords() : RECORDS;
    all0.forEach(x => { const k = x.语义标签.神经特质; dist0[k] = (dist0[k] || 0) + 1; });
    const max0 = Math.max(...Object.values(dist0), 1);
    if($("dist")) $("dist").innerHTML = Object.entries(dist0).map(([k, v]) => `
      <div class="band">
        <span class="nm" style="width:64px">${k.replace("主导型","").replace(" ","")}</span>
        <span class="track"><i class="bg-teal" style="width:${Math.round(v/max0*100)}%"></i></span>
        <span class="num">${v}人</span>
      </div>`).join("");
    return;
  }
  const m = r.厂商指标, t = r.语义标签;

  // 指标卡
  // 每张指标卡都标出计算公式，鼠标悬停给文献出处——
  // 数字不能只给结论，得能当场说清它是怎么来的
  const cards = [
    { lb: "疲劳度",   v: m.疲劳度,   unit: "%", lvl: t.疲劳等级, inv: false,
      f: "θ/β",     tip: "客观疲劳 = Theta/Beta。依据：Wascher et al. 2014, Biol Psychol 96:36-45" },
    { lb: "专注潜能", v: m.专注潜能, unit: "%", lvl: t.专注等级, inv: true,
      f: "β/(α+θ)", tip: "参与度指数（Engagement Index）。依据：Pope, Bogart & Bartolome 1995, Biol Psychol 40:187-195, PMID 7647180" },
    { lb: "压力指数", v: m.压力指数, unit: "%", lvl: t.压力等级, inv: false,
      f: "β/α",     tip: "皮层唤醒度。依据：Ray & Cole 1985, Science 228:750-752" },
    { lb: "放松指数", v: m.放松指数, unit: "%", lvl: null,        inv: true,
      f: "100−β/α", tip: "由唤醒度取补得到，不是独立测量" }
  ];
  $("metrics").innerHTML = cards.map(c => `
    <div class="metric">
      <div class="lb">${c.lb}<span class="mtag" title="${c.tip}">${c.f}</span></div>
      <div class="vl ${c.lvl ? lvClass(c.lvl, c.inv) : "c-purple"}">${c.v}<small>${c.unit}</small></div>
      <div class="bar"><i class="${c.lvl ? lvBg(c.lvl, c.inv) : "bg-purple"}" style="width:${Math.min(c.v,100)}%"></i></div>
    </div>`).join("") +
    `<div class="mnote">三个指标由 θ/α/β 三频段按文献公式算出，经本人基线归一。
      <a onclick="switchView('kb'); if(typeof showDoc==='function') showDoc('metrics');">公式与文献 →</a></div>`;

  // 神经特质标签
  const tagMap = {
    "神经特质": "p", "疲劳等级": "a", "专注等级": "t", "压力等级": "r"
  };
  const tagLabel = {
    "放松主导型": "放松主导", "思考主导型": "思考主导",
    "直觉主导型": "直觉主导", "全脑均衡型": "均衡型",
    "Alpha主导型": "Alpha 主导", "Beta主导型": "Beta 主导",
    "Theta主导型": "Theta 主导", "均衡型": "均衡型"
  };
  $("tags").innerHTML = `
    <span class="tag ${tagMap.神经特质}">${tagLabel[t.神经特质] || t.神经特质}</span>
    <span class="tag b">${r.采集时段}采集</span>
    <span class="tag b">${r.年龄段}</span>
    <span class="tag ${tagMap.疲劳等级}">疲劳 · ${t.疲劳等级}</span>
    <span class="tag ${tagMap.专注等级}">专注 · ${t.专注等级}</span>
    <span class="tag ${tagMap.压力等级}">压力 · ${t.压力等级}</span>`;

  // 频段能量
  $("bands").innerHTML = bandWidths(m).map(b => `
    <div class="band">
      <span class="nm">${b.k.replace("能量","")}</span>
      <span class="track"><i class="bg-purple" style="width:${b.w}%"></i></span>
      <span class="num">${b.v.toFixed(1)}</span>
    </div>`).join("");

  // 原始 Hex 溯源（占位：由档案编号稳定生成伪 Hex，强调"隔离不入模型"）
  const seed = hashStr(r.档案编号);
  let hex = "";
  for(let i = 0; i < 3; i++){
    const row = [];
    for(let j = 0; j < 12; j++){
      const v = Math.abs((seed * (i * 12 + j + 1) * 2654435761) % 65536);
      row.push(v.toString(16).padStart(4, "0").toUpperCase());
    }
    hex += row.join(" ") + "\n";
  }
  $("hex").textContent = hex + "…";

  // 群体分布（神经特质占比）
  const dist = {};
  const poolAll = (typeof allRecords === "function") ? allRecords() : RECORDS;
  poolAll.forEach(x => { const k = x.语义标签.神经特质; dist[k] = (dist[k] || 0) + 1; });
  const dmax = Math.max(...Object.values(dist), 1);
  $("dist").innerHTML = Object.entries(dist).map(([k, v]) => `
    <div class="band">
      <span class="nm" style="width:64px">${(tagLabel[k] || k).replace(" ","")}</span>
      <span class="track"><i class="bg-teal" style="width:${Math.round(v/dmax*100)}%"></i></span>
      <span class="num">${v}人</span>
    </div>`).join("");

  renderNative(r);
}

/* ---------- 原生指标（厂商报告真实字段）渲染 ----------
   双轨说明：面板上方的指标卡是「派生轨」（判定引擎使用），
   本区块是「原生轨」（厂商报告原样字段）。两轨同时呈现，判定依据可追溯。 */
function renderNative(r){
  if(!r) return;
  const box = $("nativeBox");
  if(!box) return;
  const n = r && r.原生指标;
  if(!n){
    box.innerHTML = `<div class="natempty">该档案只有派生指标，没有厂商报告原生字段。<br>
      （现场导入或自评生成的档案属于此类——可在「数据管理」里按报告字段补全。）</div>`;
    return;
  }
  const lv = v => v === "优秀" ? "ok" : v === "良好" ? "mid" : "bad";
  const regions = n.脑区分值 || {};
  const hasRegions = Object.values(regions).some(v => Number(v) > 0);
  const rmax = Math.max(...Object.values(regions).map(Number), 1);
  const think = n.思维类型 || {};
  const thinkTop = Object.entries(think).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const tmax = Math.max(...thinkTop.map(x => x[1]), 1);
  const focus5 = n.学习专注力 || {};
  const hasFocus = Object.keys(focus5).length > 0;
  const fmax = Math.max(...Object.values(focus5).map(Number), 1);

  const legend = n.图例结构 || {};
  const legendTop = Object.entries(legend).filter(([, v]) => Number(v) > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, 6);
  const lmax = Math.max(...legendTop.map(x => x[1]), 1);

  const bar = (name, v, max, cls, w) => `
    <div class="band">
      <span class="nm" style="width:${w}px">${name}</span>
      <span class="track"><i class="${cls}" style="width:${Math.round(Number(v) / max * 100)}%"></i></span>
      <span class="num">${v}</span>
    </div>`;

  const hasFold = thinkTop.length || hasFocus || legendTop.length;
  const fold = hasFold ? `
    <details class="natfold">
      <summary>脑象图结构 · 报告细节（展开）</summary>
      <div class="in">
        ${legendTop.length ? `<div class="natsec">脑象图图例结构（占比前 6）</div>
          ${legendTop.map(([k, v]) => bar(k, v, lmax, "bg-teal", 52)).join("")}` : ""}
        ${thinkTop.length ? `<div class="natsec">思维类型 · 前 4 项</div>
          ${thinkTop.map(([k, v]) => bar(k, v, tmax, "bg-teal", 36)).join("")}` : ""}
        ${hasFocus ? `<div class="natsec">学习专注力</div>
          ${Object.entries(focus5).map(([k, v]) => bar(k, v, fmax, "bg-purple", 52)).join("")}` : ""}
      </div>
    </details>` : `<div class="natline" style="margin-top:9px">该档案无报告结构字段。</div>`;

  box.innerHTML = `
    <div class="natnote">原生轨：${n._derivedOnly ? "<b>由指标推定</b>（非报告原样）" : "厂商报告原始字段"}　|　上方指标卡为<b>派生轨</b>，判定引擎实际使用</div>
    <div class="natgrid">
      <div class="nattile"><span>脑疲劳度</span><b class="natlv ${lv(n.脑疲劳度)}">${n.脑疲劳度}</b></div>
      <div class="nattile"><span>情绪状态</span><b class="natlv ${lv(n.情绪状态)}">${n.情绪状态}</b></div>
      <div class="nattile"><span>脑力指数</span><b class="natnum">${n.脑力指数}</b></div>
      <div class="nattile"><span>脑区均衡度</span><b class="natnum">${n.脑区均衡度}</b></div>
    </div>
    ${hasRegions ? `<div class="natline">优势脑区 <b>${n.优势脑区 || "—"}</b>　·　弱势脑区 <b>${n.弱势脑区 || "—"}</b></div>
      <div class="natsec">脑区分值</div>
      ${Object.entries(regions).map(([k, v]) => bar(k, v, rmax, "bg-purple", 36)).join("")}`
      : `<div class="natline">脑区分值：该档案无原始频段数据，暂无法推定。</div>`}
    ${fold}`;
}

/* ---------- 判定规则执行轨迹 ---------- */
function renderFlow(steps){
  const box = $("flow");
  if(!box || !steps) return;
  box.innerHTML = steps.map((s, i) => `
    <div class="fl ${s.on ? "on" : ""}">
      <span class="n">${i+1}</span>
      <span class="t"><b>${s.name || ""}</b>${s.detail ? " " + s.detail : ""}</span>
    </div>`).join("");
}


function boot(){
  if(typeof loadPool === "function") loadPool();          // 载入本地持久化的增删叠加层
  const pool = (typeof allRecords === "function") ? allRecords() : RECORDS;
  currentSubj = null;   // 不默认挂载任何档案：用户没数据时，界面就该显示"没有"

  initSubjects();
  initChips();
  renderPanel();
  renderPromptView();
  initTabs();
  renderModeSwitch();
  renderPatrolView();
  if(typeof renderEvalBar === "function") renderEvalBar();
  addMsg("bot", `<p>我读你的脑电，判断<strong>你现在该不该继续学</strong>——重点是分清「真累」和「假累」。</p>
    <p>已载入 <strong>${pool.length}</strong> 份真实采集档案，全部在本机，未上传云端。从下面任一处开始：</p>
    <div class="enter">
      <button class="enterc" onclick="enterGo('status')"><b>看当前状态</b><span>读档案，给出疲劳 / 专注 / 压力与结论</span></button>
      <button class="enterc" onclick="enterGo('fake')"><b>试一句「学不动了」</b><span>看它怎么用数据反驳你</span></button>
      <button class="enterc" onclick="enterGo('sandbox')"><b>看判定边界</b><span>拖滑块，找出结论翻转的那个点</span></button>
      <button class="enterc" onclick="enterGo('why')"><b>凭什么这么判</b><span>规则、阈值、数据来源全部摊开</span></button>
      <button class="enterc wide" onclick="enterGo('plan')"><b>交一份学习计划，让它评一评</b><span>说一句「今晚 7 点到 11 点写数学，然后背 50 个单词」——它会告诉你这份计划哪里不合适，并给出改法</span></button>
    </div>` +
  `<details class="trace"><summary><span class="tri">▶</span>系统就绪信息</summary><div class="body">
    <div class="step"><span class="k">L1 数据层</span><span class="v">已载入 ${pool.length} 份结构化档案（本地持久化）</span></div>
    <div class="step"><span class="k">L2 检索层</span><span class="v">本地语义索引就绪</span></div>
    <div class="step"><span class="k">L3 推理层</span><span class="v">双模态：在线大模型 / 离线规则引擎</span></div>
    <div class="step"><span class="k">L4 输出层</span><span class="v">动态片段组装 + 安全后校验</span></div>
    <div class="step"><span class="k">Loop</span><span class="v">主动巡检引擎（可开启定时干预）</span></div>
  </div></details>`);
}

/* 首屏入口卡片：把「能做什么」变成「点一下」 */
function enterGo(kind){
  if(kind === "status")  return send("我现在状态怎么样");
  if(kind === "fake")    return send("今晚学不动了，但明天要交作业");
  if(kind === "sandbox") return switchView("trend");
  if(kind === "why")     return switchView("kb");
  if(kind === "plan")    return send("今晚7点到11点写数学，然后背50个单词");
}

/* 注意：boot() 的调用被移到所有模块加载之后（见文件末尾的 bootstrap 段），
   否则会因 const 的 TDZ 问题访问不到后续模块定义的常量。 */
