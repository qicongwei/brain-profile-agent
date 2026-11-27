/* ============================================================
   状态自评模块（Intake / Self-Report）
   ------------------------------------------------------------
   为「没有脑电数据」的用户提供冷启动评估通道：
       结构化问卷  →  三维度加权打分  →  数值  →  语义等级
                                              ↓
                                   与导入通道同构的档案
                                              ↓
       判定 / 回复 / 趋势 / 巡检  —— 与有数据用户完全同一条链路

   设计原则（也是产品态度）：
     自评是「主观信号」，设备采集是「客观信号」，两者存在系统性偏差。
     我们不假装它们是同一件事——档案上会明确标注来源与置信度，
     并把「主观说累 / 客观不累」这类差异本身，作为假性疲劳的识别线索。
   ============================================================ */

/* ---------- 问卷题库 ----------
   每题一个维度，选项带权重（0~1，越大越"差"或越"强"）。
   dim: fatigue 疲劳 / focus 专注 / stress 压力
   higherIsBetter: 该维度是否越高越好（用于统一折算）
*/
const INTAKE_QUESTIONS = [
  {
    id: "q1", dim: "fatigue", text: "过去两小时，你的注意力能维持多久不跑神？",
    opts: [
      { t: "基本能一直专注", w: 0.05 },
      { t: "偶尔跑神，能自己拉回来", w: 0.30 },
      { t: "频繁跑神，需要反复重启", w: 0.65 },
      { t: "盯着屏幕走神，读不进去", w: 0.90 }
    ]
  },
  {
    id: "q2", dim: "fatigue", text: "身体上的疲惫感有多明显？",
    opts: [
      { t: "没什么感觉", w: 0.05 },
      { t: "眼睛有点干涩", w: 0.28 },
      { t: "肩颈发沉，想趴一会儿", w: 0.62 },
      { t: "头昏沉，身体在抗拒继续", w: 0.92 }
    ]
  },
  {
    id: "q3", dim: "fatigue", text: "如果现在立刻去休息，你觉得自己需要多久能恢复？",
    opts: [
      { t: "几分钟走走就行", w: 0.08 },
      { t: "十几分钟闭眼休息", w: 0.32 },
      { t: "需要睡一会儿才缓得过来", w: 0.70 },
      { t: "感觉怎么都不够", w: 0.93 }
    ]
  },
  {
    id: "q4", dim: "focus", text: "此刻面对手头的任务，你的投入意愿如何？",
    opts: [
      { t: "挺想推进的，思路清晰", w: 0.92 },
      { t: "能做，但需要一点启动成本", w: 0.62 },
      { t: "不太想碰，觉得枯燥", w: 0.30 },
      { t: "完全提不起劲", w: 0.10 }
    ]
  },
  {
    id: "q5", dim: "focus", text: "现在做一道需要动脑的题，你有多大信心？",
    opts: [
      { t: "很有把握，脑子是转得动的", w: 0.90 },
      { t: "应该可以，慢一点而已", w: 0.60 },
      { t: "有点吃力", w: 0.30 },
      { t: "大概率做不出来", w: 0.08 }
    ]
  },
  {
    id: "q6", dim: "stress", text: "想到接下来的截止日期和任务量，你的感受是？",
    opts: [
      { t: "心里有数，按计划来就行", w: 0.08 },
      { t: "有点紧，但还压得住", w: 0.32 },
      { t: "挺焦虑的，老是想着这事", w: 0.66 },
      { t: "一想到就发慌，甚至不想开始", w: 0.92 }
    ]
  },
  {
    id: "q7", dim: "stress", text: "最近睡眠或情绪状态怎么样？",
    opts: [
      { t: "睡得还行，情绪稳定", w: 0.08 },
      { t: "偶尔睡不好或烦躁", w: 0.34 },
      { t: "经常入睡难 / 情绪起伏大", w: 0.68 },
      { t: "持续睡不好，明显紧绷", w: 0.92 }
    ]
  },
  {
    id: "q8", dim: "fatigue", text: "现在让你再学一小时，你的第一反应是？",
    opts: [
      { t: "没问题，正好进入状态", w: 0.06 },
      { t: "可以试试", w: 0.34 },
      { t: "有点抗拒，但也不是完全不行", w: 0.60 },
      { t: "强烈抗拒，想逃", w: 0.94 }
    ]
  }
];

/* 对话式快速探针：用户直接用一句话描述，走关键词打分（与引擎意图识别同风格） */
const INTAKE_PROBES = [
  { re: /(完全|一点都|根本)?(不想|提不起|学不动|撑不住|扛不住)/, dim: "fatigue", w: 0.85, tag: "强疲劳信号" },
  { re: /(特别|很|非常|太|好)(累|困|疲|乏)/,                  dim: "fatigue", w: 0.80, tag: "强疲劳信号" },
  { re: /(有点|稍微|略微|比较)(累|困|疲|乏)/,                  dim: "fatigue", w: 0.35, tag: "弱疲劳信号" },
  { re: /(烦躁|焦虑|紧张|慌|压力|烦|急|着急|赶|来不及|截止)/,   dim: "stress",  w: 0.75, tag: "压力信号" },
  { re: /(专注|投入|思路|状态|感觉)(很|挺|还)?(好|清晰|在线|不错|可以)/,  dim: "focus", w: 0.85, tag: "高专注信号" },
  { re: /(走神|跑神|读不进去|集中不了|静不下来|看不进去)/,       dim: "focus",   w: 0.20, tag: "低专注信号" },
  { re: /(枯燥|没意思|无聊|不想做|没意义|没劲)/,                dim: "focus",   w: 0.25, tag: "动机不足信号" },
  { re: /(困得|眼睛睁不开|脑子不转|头昏|脑袋.{0,3}沉|脑子.{0,3}沉|头.{0,2}沉)/, dim: "fatigue", w: 0.90, tag: "生理疲劳信号" },
  { re: /(还想|想再|继续|推一推|推进|试试|再撑)/,               dim: "focus",   w: 0.72, tag: "继续意愿信号" },
  { re: /(还行|还好|可以|没问题|没事|挺好的|不错)/,             dim: "focus",   w: 0.75, tag: "中性偏好信号" }
];

/* ---------- 打分：问卷答案 → 三维度数值 ---------- */
function scoreIntake(answers, questions){
  // answers: { q1: 2, q2: 1, ... } 值为选项下标
  const buckets = { fatigue: [], focus: [], stress: [] };
  const qs = questions || INTAKE_QUESTIONS;

  qs.forEach(q => {
    const idx = answers[q.id];
    if(idx === undefined || idx === null) return;
    const opt = q.opts[idx];
    if(!opt) return;
    buckets[q.dim].push(opt.w);
  });

  const avg = (a, def) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : def;

  // 疲惫维度：加权值直接就是"越差越高"→ 映射到 疲劳度 %
  const f = avg(buckets.fatigue, 0.4);
  // 专注维度：题目权重里已按"越高越好"设计 → 直接当作 专注潜能 %
  const a = avg(buckets.focus, 0.6);
  // 压力维度：越高越差 → 压力指数 %
  const s = avg(buckets.stress, 0.3);

  // 对疲劳附加一点"专注反哺"：专注高时，主观疲劳的可信度下降（主观偏差提示）
  const raw = {
    疲劳度:   Math.round(f * 100),
    专注潜能: Math.round(a * 100),
    压力指数: Math.round(s * 100)
  };

  // 神经特质在无脑电数据时不可推断 → 由专注/压力组合给出行为学近似
  let trait = "均衡型（自评）";
  if(raw.专注潜能 >= 75 && raw.压力指数 < 40) trait = "高投入型（自评）";
  else if(raw.专注潜能 < 50 && raw.压力指数 >= 65) trait = "耗竭倾向型（自评）";
  else if(raw.压力指数 >= 65) trait = "压力敏感型（自评）";

  return { metrics: raw, trait, filled: Object.keys(answers).length };
}

/* ---------- 对话探针：一句话 → 三维度数值（用于"对话式评估"入口） ---------- */
function probeIntake(text){
  const t = (text || "").trim();
  const hits = [];
  let fw = [], aw = [], sw = [];       // 各维度命中的权重（用于平均，避免多词叠加爆表）

  INTAKE_PROBES.forEach(p => {
    if(!p.re.test(t)) return;
    hits.push(p.tag);
    if(p.dim === "fatigue") fw.push(p.w);
    if(p.dim === "focus")   aw.push(p.w);
    if(p.dim === "stress")  sw.push(p.w);
  });

  const avg = (arr, def) => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : def;
  // 有命中：以命中均值为主，向中性收缩 40%（单句信息量有限，不宜给极端值）
  const shrink = (v, neutral) => neutral + (v - neutral) * 0.6;

  let f = fw.length ? shrink(avg(fw, 0.4), 0.4) : 0.4;
  let a = aw.length ? shrink(avg(aw, 0.6), 0.6) : 0.6;
  let s = sw.length ? shrink(avg(sw, 0.3), 0.3) : 0.3;

  const clamp = v => Math.max(0, Math.min(100, Math.round(v * 100)));

  return {
    疲劳度:   clamp(f),
    专注潜能: clamp(a),
    压力指数: clamp(s),
    hits: hits.length ? hits : ["未命中明确信号（按中性先验估算）"],
    confidence: hits.length >= 2 ? "中" : "低"
  };
}

/* ---------- 生成自评档案（与 makeProvisionalRecord 字段同构） ---------- */
function makeSelfRecord(metrics, trait, source, note){
  const lev = {
    疲劳等级: toLevel("疲劳度", metrics.疲劳度),
    专注等级: toLevel("专注潜能", metrics.专注潜能),
    压力等级: toLevel("压力指数", metrics.压力指数)
  };
  const degraded = [];
  Object.keys(lev).forEach(k => { if(lev[k] === null){ lev[k] = "中"; degraded.push(k); } });

  // 原生轨：自评没有设备频段数据，故由派生轨推定（脑区分值留空）
  const bands = { Alpha: 0, Beta: 0, Theta: 0, Delta: 0 };

  return {
    档案编号: "USER-SELF",
    采集日期: new Date().toISOString().slice(0,10),
    采集时段: source === "dialogue" ? "对话自评" : "问卷自评",
    性别: "—", 年龄段: "—",
    原始数据指针: {
      文件: source === "dialogue" ? "（无设备数据 · 对话推断）" : "（无设备数据 · 问卷推断）",
      点位: [], 采样率: "—"
    },
    原生指标: nativeFromDerived(lev, metrics.专注潜能, bands),
    厂商指标: {
      疲劳度:   Number(metrics.疲劳度)   || 0,
      专注潜能: Number(metrics.专注潜能) || 0,
      放松指数: Math.max(0, 100 - (Number(metrics.压力指数) || 0) - 10),
      压力指数: Number(metrics.压力指数) || 0,
      Alpha能量: 0, Beta能量: 0, Theta能量: 0, Delta能量: 0
    },
    语义标签: {
      神经特质: trait || "均衡型（自评）",
      ...lev
    },
    _provisional: true,
    _evalAt: new Date().toISOString(),
    _source: source || "questionnaire",
    _confidence: "self-report",
    _degraded: degraded,
    _note: note || "该档案由主观自评生成，未经设备采集验证，置信度低于客观脑电档案。"
  };
}

/* ---------- 档案新鲜度（供主动巡检的「状态更新提醒」使用） ----------
   有设备数据的用户，档案是某一天采集的快照。越久远，越代表不了"现在"。
   这里把「采集日期距今多少天」算出来，作为提醒的客观依据——
   提醒不是凭空的打扰，而是档案确实过期了。 */
const STALE_DAYS = 21;   // 超过 21 天视为陈旧

function daysSince(dateStr){
  if(!dateStr) return null;
  const d = new Date(dateStr + "T00:00:00");
  if(isNaN(d.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - d) / 86400000);
}

/* 返回档案的新鲜度描述（给巡检规则用） */
function freshnessOf(r){
  if(!r) return null;
  // 现场生成的档案（自评 / 上传 / 粘贴）视为刚刚产生，永远新鲜
  if(r._source || r._provisional) return null;
  if(r.档案编号 === "USER-IMPORT" || /^USER-/.test(r.档案编号 || "")) return null;
  const d = daysSince(r.采集日期);
  if(d === null) return null;
  return { days: d, stale: d >= STALE_DAYS, date: r.采集日期 };
}

/* ---------- 一键前往自评（供提醒消息的按钮调用） ---------- */
function goIntake(source){
  switchView("intake");
  const note = source === "stale"
    ? "系统检测到你的设备档案已有一段时间，正等你补一次当前状态。"
    : "系统邀请你补一次当前状态。";
  addMsg("bot", `<div class="proactive info"><div class="pav">自评</div><div class="pbody">
      <div class="ptitle">状态自评通道已打开</div>
      <div class="ptext">${note}填完问卷或说一句话，生成的<b>自评档案</b>会与设备档案走同一条判定链路，
      用于校准此刻的判断。</div>
      <div class="pmeta">主观自评 · 用于补充设备快照的时间盲区</div>
    </div></div>`);
}

/* ---------- 渲染自评视图 ---------- */
const INTAKE_DIM_META = {
  fatigue: { name: "疲惫感", color: "var(--red)" },
  focus:   { name: "专注度", color: "var(--purple)" },
  stress:  { name: "压力感", color: "var(--amber)" }
};

function renderIntakeView(){
  const box = $("intakeBody");
  if(!box) return;

  const QS = ensureQuestions();
  const qHtml = QS.map((q, qi) => `
    <div class="iqcard" data-qid="${q.id}">
      <div class="iqhead">
        <span class="iqn">${qi + 1}</span>
        <span class="iqdim ${q.dim}">${INTAKE_DIM_META[q.dim].name}</span>
        <span class="iqt">${q.text}</span>
      </div>
      <div class="iqopts">
        ${q.opts.map((o, oi) => `
          <label class="iqopt">
            <input type="radio" name="${q.id}" value="${oi}">
            <span>${o.t}</span>
          </label>`).join("")}
      </div>
    </div>`).join("");

  box.innerHTML = `
    <div class="impgrid">
      <div class="impcol">
        <div class="card">
          <h3><span class="layer">通道</span> 状态自评问卷</h3>
          <p class="pnote">没有脑电数据也能用。<b>${QS.length}</b> 道题覆盖「疲惫 / 专注 / 压力」三个维度——
            题目按当前时段、上次结果与档案缺口动态生成，<b>每次不完全一样</b>。答完即生成一份自评档案，与设备采集的档案走完全相同的判定链路。</p>
          <div class="iqprogress"><div class="iqbar" id="iqBar"></div></div>
          <div class="iqmeta"><span id="iqCount">已答 0 / ${QS.length}</span><span id="iqHint">三个维度各答 1 题即可生成，答满更准</span></div>
        </div>

        <div class="iqlist" id="iqList">${qHtml}</div>

        <div class="card">
          <div class="impbtns">
            <button class="pbtn" id="iqRun">生成自评档案并判定</button>
            <button class="pbtn ghost" id="iqSample">快速填充（模拟「累但专注」）</button>
            <button class="pbtn ghost" id="iqReset">重置</button>
          </div>
          <div class="impfeed" id="iqFeed"></div>
        </div>
      </div>

      <div class="impcol">
        <div class="card">
          <h3><span class="layer">对话</span> 一句话快速评估</h3>
          <p class="pnote">不想填问卷？直接描述你现在的感觉，系统按关键词信号打分为三维度数值。
            这是问卷的<b>轻量替代</b>，置信度标注为「低 / 中」。</p>
          <textarea class="impta" id="dlgText" spellcheck="false"
            placeholder="例如：今晚脑袋有点沉，但作业还想推一推，心里挺急的"></textarea>
          <div class="impbtns">
            <button class="pbtn" id="dlgRun">按这句话评估</button>
            <button class="pbtn ghost" id="dlgSample">填入示例</button>
          </div>
          <div class="impfeed" id="dlgFeed"></div>
        </div>

        <div class="card">
          <h3><span class="layer">映射</span> 自评 → 语义等级</h3>
          <p class="pnote">与导入通道共用同一张阈值表（<code>THRESHOLDS</code>），口径完全一致。</p>
          <div id="iqMap"><div class="pempty">尚未生成自评档案</div></div>
        </div>

        <div class="card">
          <h3><span class="layer">对比</span> 与上一次评估</h3>
          <div id="iqDelta"><div class="pempty">完成评估后，这里显示与上次的差值</div></div>
        </div>

        <div class="card">
          <h3><span class="layer">判定</span> 规则执行结果</h3>
          <div id="iqJudge"><div class="pempty">完成问卷或对话评估后，这里显示完整判定链路</div></div>
        </div>

        <div class="card">
          <h3><span class="layer">说明</span> 关于自评数据</h3>
          <div class="flexnote">
            <p>自评是<b>主观信号</b>，脑电是<b>客观信号</b>。二者存在系统性偏差——人往往会高估或低估自己的状态。</p>
            <p>因此自评档案会带 <code>_confidence: self-report</code> 标记，在画像、趋势、巡检中都被显式区别对待。这<b>不是缺陷，是产品态度</b>：把「主观说累、客观不累」这类差异本身，作为假性疲劳的识别线索。</p>
            <p>评估结果<b>就地更新你当前那份档案</b>（首次评估会创建 <code>USER-001</code>）——旧数值压进 <code>_history</code>，所以档案池里始终只有一条"我的档案"，但每次都看得出你从上次到现在变了多少。档案不出本机。</p>
          </div>
        </div>
      </div>
    </div>
  `;

  // 进度与计数
  const refreshCount = () => {
    const n = document.querySelectorAll(".iqlist input[type=radio]:checked").length;
    if($("iqCount")) $("iqCount").textContent = `已答 ${n} / ${QS.length}`;
    if($("iqBar")) $("iqBar").style.width = (n / QS.length * 100) + "%";
  };
  document.querySelectorAll(".iqlist input[type=radio]").forEach(r => {
    r.onchange = refreshCount;
  });

  $("iqRun").onclick   = runIntake;
  $("iqReset").onclick = () => { renderIntakeView(); };
  $("iqSample").onclick = () => {
    // 「累但专注」：疲劳中高、专注高、压力中 —— 恰好落在假性疲劳区
    const byDim = { fatigue: 2, focus: 0, stress: 1 };
    document.querySelectorAll(".iqcard").forEach(card => {
      const q = QS.find(x => x.id === card.dataset.qid);
      if(!q) return;
      const v = byDim[q.dim] !== undefined ? byDim[q.dim] : 1;
      const el = card.querySelector(`input[value="${v}"]`);
      if(el) el.checked = true;
    });
    refreshCount();
  };

  $("dlgSample").onclick = () => {
    $("dlgText").value = "今晚脑袋有点沉，但作业还想推一推，心里挺急的";
  };
  $("dlgRun").onclick = runDialogueIntake;

  refreshCount();
}

/* ---------- 执行：问卷 → 档案 → 判定 ---------- */
function runIntake(){
  const QS = ensureQuestions();
  const answers = {};
  QS.forEach(q => {
    const el = document.querySelector(`.iqlist input[name="${q.id}"]:checked`);
    if(el) answers[q.id] = Number(el.value);
  });

  const feed = $("iqFeed");
  const answered = Object.keys(answers).length;

  // 覆盖校验：三个维度必须各有作答，否则缺的那个维度全靠中性先验，结论不可信
  const dimNames = { fatigue: "疲惫", focus: "专注", stress: "压力" };
  const hit = { fatigue: 0, focus: 0, stress: 0 };
  QS.forEach(q => { if(answers[q.id] !== undefined && hit[q.dim] !== undefined) hit[q.dim]++; });
  const miss = Object.keys(hit).filter(d => hit[d] === 0).map(d => dimNames[d]);

  if(answered < 3 || miss.length){
    feed.className = "impfeed bad";
    feed.innerHTML = miss.length
      ? `✗ 「${miss.join(" / ")}」还没有作答。三个维度都要有依据，否则那一维只能按中性先验补，结论不可信。`
      : `✗ 至少回答 3 题才能评估（当前 ${answered} 题）。`;
    return;
  }

  const sc = scoreIntake(answers, QS);
  feed.className = "impfeed ok";
  feed.innerHTML = `✓ 已采集 <b>${answered}</b> 题自评，覆盖 ${Object.keys(
    QS.filter(q => answers[q.id] !== undefined)
      .reduce((m, q) => (m[q.dim] = 1, m), {})).length} 个维度${answered < QS.length ? "，未答题目按中性先验补" : "，题目已答满"}`;

  const rec = makeSelfRecord(sc.metrics, sc.trait, "questionnaire");
  finishIntake(rec, sc.metrics, `自评问卷（${answered}/${QS.length} 题）`);
}

/* ---------- 执行：对话探针 → 档案 → 判定 ---------- */
function runDialogueIntake(){
  const txt = $("dlgText").value;
  const feed = $("dlgFeed");

  if(!txt.trim()){
    feed.className = "impfeed bad";
    feed.innerHTML = `✗ 请先输入一句描述你当前状态的话。`;
    return;
  }

  const pr = probeIntake(txt);
  feed.className = "impfeed ok";
  feed.innerHTML = `✓ 命中 ${pr.hits.length} 个信号：${pr.hits.map(h => `<b>${h}</b>`).join(" / ")}　置信度：<b>${pr.confidence}</b>`;

  const trait = pr.疲劳度 >= 65 ? "耗竭倾向型（对话推断）"
              : pr.专注潜能 >= 75 ? "高投入型（对话推断）"
              : "均衡型（对话推断）";
  const rec = makeSelfRecord(pr, trait, "dialogue",
    "该档案由一句话对话推断生成，信息量低于问卷，置信度较低。");

  finishIntake(rec, pr, `对话探针：「${txt.trim().slice(0, 20)}${txt.trim().length > 20 ? "…" : ""}」`);
}

/* ---------- 汇合：渲染映射表 + 判定链路 + 交接按钮 ---------- */
/* 评估落地：优先"更新当前档案"，而不是另存一条
   - 只在当前档案属于用户自己（USER-xxx 或带 _source）时更新
   - 内置被试样本不动，避免覆盖别人的数据
   - 每次评估的旧值压进 _history，用于跨次对比与时间序列 */
function commitEval(rec){
  const prev = (typeof activeRecord === "function") ? activeRecord() : null;
  const isMine = !!(prev && (prev._source || /^USER-/.test(prev.档案编号 || "")));
  const qids = (typeof CURRENT_QUESTIONS !== "undefined" && CURRENT_QUESTIONS.length)
    ? CURRENT_QUESTIONS.map(q => q.id) : [];

  if(isMine && prev !== rec){
    const om = prev.厂商指标 || {};
    const snap = {
      _evalAt: prev._evalAt || prev.采集日期 || "",
      疲劳度: Number(om.疲劳度) || 0,
      专注潜能: Number(om.专注潜能) || 0,
      压力指数: Number(om.压力指数) || 0
    };

    prev.厂商指标 = rec.厂商指标;
    prev.语义标签 = rec.语义标签;
    prev.原生指标 = rec.原生指标;
    prev.采集日期 = rec.采集日期;
    prev.采集时段 = rec.采集时段;
    prev._evalAt = rec._evalAt;
    prev._source = rec._source;
    prev._confidence = rec._confidence;
    prev._degraded = rec._degraded;
    prev._qids = qids;
    prev._history = (prev._history || []).concat([snap]);

    addRecords(prev);                 // 同编号覆盖写回，不新增一条
    tempRecord = prev;
    if($("tempTag")) $("tempTag").classList.add("show");
    if(typeof initSubjects === "function") initSubjects();
    if(typeof renderPanel === "function") renderPanel();
    if(typeof renderPoolList === "function") renderPoolList();
    return { rec: prev, updated: true, times: (prev._history || []).length + 1 };
  }

  rec._qids = qids;
  renderedTempRecord(rec);
  return { rec: rec, updated: false, times: 1 };
}

function finishIntake(rec, metrics, srcLabel){
  // 映射表
  const rows = ["疲劳度","专注潜能","压力指数"].map(f => {
    const v = metrics[f];
    const lv = toLevel(f, v);
    const th = THRESHOLDS[f];
    const range = f === "专注潜能" ? `≥75 高 / <50 低` : `≥65 高 / <40 低`;
    return `<tr>
      <td>${th.label}</td>
      <td><b>${v}${th.unit}</b></td>
      <td style="color:var(--ink3);font-size:11.5px">${range}</td>
      <td><span class="lvpill ${lv === "高" ? "hi" : lv === "低" ? "lo" : "mid"}">${lv}</span></td>
    </tr>`;
  }).join("");

  $("iqMap").innerHTML = `
    <table class="imptable">
      <thead><tr><th>维度</th><th>自评值</th><th>参考区间</th><th>语义等级</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="impwarn">来源：${srcLabel}　·　置信度标记：<b>self-report</b>（主观自评，低于设备采集）</div>`;

  // 判定链路（与导入通道同一句探测语句，保证可比）
  const probe = "我感觉学不动了";
  const intentInfo = scoreIntent(probe);
  const res = judge(intentInfo.intent, rec, coachEnabled);

  const verdictClass = {
    "真性疲劳": "danger", "假性疲劳": "warn", "假性疲劳_熔断": "warn",
    "假性疲劳_用户关闭": "muted", "中性": "ok", "状态报告": "ok", "计划建议": "ok", "闲聊": "muted"
  }[res.verdict] || "ok";

  $("iqJudge").innerHTML = `
    <div class="impverdict ${verdictClass}">
      <span class="ivl">判定结果</span>
      <span class="ivv">${res.verdict}</span>
    </div>
    <div class="flow">
      ${res.steps.map((s,i) => `
        <div class="fl ${s.on ? "on" : ""}">
          <span class="n">${i+1}</span>
          <span class="t"><b>${s.name}</b> ${s.detail}</span>
        </div>`).join("")}
    </div>
    <div class="impmeta">
      探测语句：<code>${probe}</code> → 识别为「${intentInfo.intent}」
    </div>
    <div class="impbtns">
      <button class="pbtn" id="iqToChat">用这份自评档案去对话 →</button>
      <button class="pbtn ghost" id="iqToTrend">在趋势图中查看 →</button>
      <button class="pbtn ghost" id="iqAgain">再评一次（换一批题）</button>
    </div>
  `;

  const committed = commitEval(rec);
  const live = committed.rec;

  const go = $("iqToChat");
  if(go) go.onclick = () => {
    switchView("demo");
    addMsg("bot", `<div class="proactive info"><div class="pav">自评</div><div class="pbody">
      <div class="ptitle">已载入你的档案 ${live.档案编号}${committed.updated ? "（已更新 · 第 " + committed.times + " 次评估）" : ""}</div>
      <div class="ptext">疲劳 ${live.厂商指标.疲劳度}% · 专注 ${live.厂商指标.专注潜能}% · 压力 ${live.厂商指标.压力指数}%。
      该档案来自你的<b>主观自评</b>，已接入与设备数据相同的判定链路。</div>
      <div class="pmeta">置信度 self-report · 非设备采集</div>
    </div></div>`);
  };

  const gt = $("iqToTrend");
  if(gt) gt.onclick = () => { switchView("trend"); };

  const ag = $("iqAgain");
  if(ag) ag.onclick = () => {
    if(typeof startEval === "function") startEval();
    else { renderIntakeView(); }
  };

  // 清空题目缓存：下一次进自评页会重新出题（保证"再评一次题目不一样"）
  if(typeof CURRENT_QUESTIONS !== "undefined") CURRENT_QUESTIONS = [];

  // 与上一次评估对比 + 标记本次会话已完成评估
  if(typeof renderEvalDelta === "function") renderEvalDelta(live, metrics);
  if(typeof markEvalDone === "function") markEvalDone();
}
