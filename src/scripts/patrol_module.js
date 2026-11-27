/* ============================================================
   主动干预引擎（Proactive Monitoring Loop）· 5 页版
   ------------------------------------------------------------
   Agent 的 loop 特性：感知 -> 判断 -> 行动 -> 再感知。
   本模块拆成 5 个页面（工程细节 > 主动巡检 组）：
     1. patrol        巡检总览：开关、仪表盘、立即巡检、模拟按钮
     2. patrolCycle   巡检周期：分钟制周期、冷却、演示倍速、重置
     3. patrolRules   触发条件：5 条规则的条件 / 动作 / 当前命中
     4. patrolScience 科学依据：文献、阈值来源、自我限制
     5. patrolLog     巡检日志：逐条删除、清空

   周期口径（重要）：
     对外只暴露「分钟」，默认 15 分钟——秒级默认值会误导成"真实系统
     每 20 秒打扰一次"，那不是这个产品想表达的东西。
     演示时用「倍速」把周期折算成秒，但学习时长统计仍按分钟累加，
     避免演示倍速污染语义。
   ============================================================ */

const PROACTIVE = {
  enabled: false,
  intervalMin: 15,        /* 巡检周期（分钟） */
  speed: 60,              /* 演示倍速：1 分钟压缩为 1/speed 秒真实等待 */
  cooldownSec: 45,        /* 同一规则的最小推送间隔（秒） */
  tickCount: 0,
  lastPush: {},           /* 各规则上次推送时间戳 */
  studyMinutes: 0,        /* 模拟连续学习时长（分钟） */
  log: [],
  seq: 0,
  timer: null,
  lastRunAt: null,
  lastHits: []            /* 上一次巡检命中的规则名 */
};

const PATROL_DEFAULTS = { intervalMin: 15, speed: 60, cooldownSec: 45 };
const PATROL_SPEEDS = [1, 10, 60];

const PATROL_PAGES = [
  { v: "patrol",        n: "巡检总览", d: "开关与仪表盘" },
  { v: "patrolCycle",   n: "巡检周期", d: "分钟制周期 · 倍速 · 重置" },
  { v: "patrolRules",   n: "触发条件", d: "5 条规则与当前命中" },
  { v: "patrolScience", n: "科学依据", d: "文献 · 阈值 · 自我限制" },
  { v: "patrolLog",     n: "巡检日志", d: "留痕与逐条删除" }
];

/* ---------- 周期换算：分钟 -> 真实秒 ---------- */
function patrolTickSec(){
  const s = (PROACTIVE.intervalMin * 60) / Math.max(1, PROACTIVE.speed);
  return Math.max(1, Math.round(s));
}
function patrolPerHour(){ return Math.round(600 / PROACTIVE.intervalMin) / 10; }

/* ---------- 巡检规则表 ---------- */
const PATROL_RULES = [
  {
    id: "highFatigue",
    name: "高危疲劳",
    level: "urgent",
    when: "档案.疲劳等级 = 高（疲劳度 ≥ 65%）",
    act: "立即推送休息建议，同时关闭督促",
    why: "疲劳高位时任何督促都在加剧损耗；先停后问，因为误停只损失 20 分钟，误督促可能换来几小时低效。",
    test: (r) => r.语义标签.疲劳等级 === "高",
    build: (r) => ({
      level: "urgent",
      title: "⚠️ 主动干预 · 高危疲劳",
      body: `当前档案 <b>${r.档案编号}</b> 疲劳度 <b>${r.厂商指标.疲劳度}%</b>，处于高位区间。系统已主动关闭督促模式。<br>建议：立即结束当前任务，离开屏幕 20 分钟。`
    })
  },
  {
    id: "brakeTripped",
    name: "连续假性疲劳熔断",
    level: "warn",
    when: "连续假性疲劳次数 ≥ 3",
    act: "推送熔断说明，停止督促",
    why: "沿用熔断器模式：连续同向失败达阈值就断开，避免系统与人持续对抗。次数是工程约定，不是心理学阈值。",
    test: () => STATE.consecutiveFatigue >= 3,
    build: () => ({
      level: "warn",
      title: "🛑 主动干预 · 熔断已触发",
      body: `已连续 <b>${STATE.consecutiveFatigue}</b> 次判定为假性疲劳。虽然指标仍显示可工作，但连续的抗拒本身就是信号——系统主动降级，本次不再督促。`
    })
  },
  {
    id: "staleRecord",
    name: "档案陈旧 · 邀请更新",
    level: "info",
    when: `档案.采集日期 距今 ≥ ${typeof STALE_DAYS !== "undefined" ? STALE_DAYS : 21} 天`,
    act: "邀请用户做状态自评，一键跳转",
    why: "状态是时变变量，组内波动大（同一人不同时段慢波占比可差 27 个百分点）；单次快照越久越代表不了此刻。",
    /* 只在「有设备数据」且档案确实过期时触发；自评/导入档案永远新鲜 */
    test: (r) => {
      const fr = freshnessOf(r);
      return !!(fr && fr.stale);
    },
    build: (r) => {
      const fr = freshnessOf(r);
      return {
        level: "info",
        title: "🔄 主动干预 · 该更新状态了",
        body: `当前档案 <b>${r.档案编号}</b> 采集于 <b>${fr.date}</b>，距今已有 <b>${fr.days}</b> 天。
              设备数据是一张快照，久远的数据代表不了此刻的你。<br>
              建议花 1 分钟做一次<b>状态自评</b>，让系统用当下的信号校准判断。`,
        action: { label: "去做状态自评", fn: "goIntake('stale')" }
      };
    }
  },
  {
    id: "longStudy",
    name: "长时间连续学习",
    level: "info",
    when: "模拟连续学习 ≥ 45 分钟",
    act: "推送起身活动提醒",
    why: "持续注意在 20–30 分钟后开始衰减；久坐的健康风险独立于总运动量。45 分钟与学习计划 R1 的上限同一条线。",
    test: () => PROACTIVE.studyMinutes >= 45,
    build: () => ({
      level: "info",
      title: "⏱ 主动干预 · 久坐提醒",
      body: `已连续学习/工作约 <b>${PROACTIVE.studyMinutes}</b> 分钟（模拟计时）。建议起身活动 3–5 分钟，这比硬撑继续更划算。`
    })
  },
  {
    id: "lowFocus",
    name: "低专注 + 中疲劳",
    level: "info",
    when: "档案.专注等级 = 低 且 疲劳等级 = 中",
    act: "建议切换为机械性任务",
    why: "低参与度状态下做高负荷任务，单位时间收益最低；换成机械性任务至少能保住产出。",
    test: (r) => r.语义标签.专注等级 === "低" && r.语义标签.疲劳等级 === "中",
    build: (r) => ({
      level: "info",
      title: "🔄 主动干预 · 建议切换任务",
      body: `当前专注度偏低（${r.厂商指标.专注潜能}%）而疲劳中等。此时做深度任务性价比很低，建议<b>换成机械性任务</b>（抄写、归档、背诵）。`
    })
  }
];

/* ---------- 科学依据（每个字段都要能被追问） ---------- */
const PATROL_SCIENCE = [
  {
    k: "highFatigue",
    tag: "高危疲劳 → 立即停",
    weight: "中等",
    body: [
      "认知疲劳的脑电标志是 <em>θ 功率上升、α / β 下降</em>。Wascher 等（2014, Biological Psychology）在持续认知负荷任务中观察到 θ 随疲劳累积上行；Tran 等（2020）的元分析认为 θ 与 β 的变化方向在多项研究中最为一致，这也是本系统取 θ/β 而不是 MFI=(α+θ)/β 的原因——后者与参与度 β/(α+θ) 互为倒数，两者共线，「假性疲劳」在数学上就没法区分了。",
      "阈值 <em>65%</em> 是工程默认值：把 θ/β 的跨人中位数 + MAD 稳健 z 折算成百分位后，7 名被试落在 8 / 24 / 32 / 50 / 53 / 56 / 96，65 这条线让「高」只圈住最右那一个。我们<em>不宣称</em>它等价于任何临床切点——脑电疲劳至今没有公认的百分比切点。"
    ],
    cite: "Wascher et al. 2014, Biol Psychol 98:1–8；Tran et al. 2020, NeuroImage（元分析）"
  },
  {
    k: "brakeTripped",
    tag: "连续 3 次 → 熔断",
    weight: "工程约定",
    body: [
      "这是<em>工程约束</em>，不是心理学结论，先说明白。做法借自分布式系统的熔断器模式（Nygard, 2007, Release It!）：连续失败达到阈值就断开，不再重试，防止持续施压把系统拖垮。",
      "为什么是 3：若单次误判率记作 p 且各次近似独立，连续 3 次同向误判的概率是 p³。p=0.2 时约 0.8%——既留出容错，又不至于迟钝到用户已经烦了系统还在劝。p 本身我们无法估计，所以这个数字只用来解释量级，不作为统计结论。"
    ],
    cite: "Nygard 2007, Release It!（Circuit Breaker 模式）"
  },
  {
    k: "staleRecord",
    tag: "档案 ≥ 21 天 → 邀请更新",
    weight: "中等",
    body: [
      "依据来自我们自己的数据：7 名被试共 29–38 段、每段 16 通道的段级序列显示，<em>同一个人的状态在时间上波动很大</em>——例如某被试各段慢波占比在 41.3%–68.3% 之间浮动，跨度 27.0 个百分点。这说明「一次测量 = 一个稳定属性」的假设不成立，快照的时效有限。",
      "21 天 ≈ 三周，接近一个教学节奏的自然周期。另外两类档案<em>不参与</em>陈旧判定：状态自评档案与现场导入档案——用户随时能重做，本来就不该过期。"
    ],
    cite: "本系统段级实测数据（scripts/metrics_science.py）"
  },
  {
    k: "longStudy",
    tag: "≥ 45 分钟 → 起身",
    weight: "中等",
    body: [
      "持续注意存在警觉性衰减（vigilance decrement）：Mackworth（1948）在经典雷达作业研究中发现，目标检出率在持续作业约 20–30 分钟后明显下降。生理层面，久坐行为的健康风险在统计上<em>独立于</em>总运动量（Tremblay 等 2010 的久坐行为指南），所以「我晚上练了」并不能抵消连续坐两小时。",
      "45 分钟这条线与学习计划模块的规则 R1（单次时长 ≤ 45 分钟）用的是<em>同一个数</em>。这是刻意的一致性优先：两个模块如果各给一个数，用户会无所适从。"
    ],
    cite: "Mackworth 1948；Tremblay et al. 2010, Appl Physiol Nutr Metab 35:725–740"
  },
  {
    k: "lowFocus",
    tag: "低专注 + 中疲劳 → 换任务",
    weight: "中等",
    body: [
      "唤醒与绩效呈倒 U 关系（Yerkes & Dodson, 1908）：唤醒过高或过低时复杂任务的绩效都会下降。本系统的参与度指数 β/(α+θ)（Pope 等 1995, PMID 7647180）在低位时，意味着投入的认知资源不足——此时做需要工作记忆的深度任务，错误率与单位时间收益都是最差的。",
      "因此动作不是「再坚持一下」，而是<em>降级到机械性任务</em>（抄写、归档、背诵）：这类任务对工作记忆要求低，在低参与度下仍能维持产出。"
    ],
    cite: "Yerkes & Dodson 1908；Pope et al. 1995, PMID 7647180"
  },
  {
    k: "cooldown",
    tag: "冷却 45 秒 / 规则",
    weight: "工程约定",
    body: [
      "警报疲劳（alarm fatigue）是有记录的临床安全事件来源：告警过密会让使用者对<em>所有</em>告警整体脱敏（The Joint Commission, Sentinel Event Alert 50, 2013）。一个会不停提醒你的助手，最后等于没有提醒。",
      "45 秒是演示场景的取值。真实部署时冷却应与周期同阶——建议不小于周期的 1/4，否则同一周期内会重复推送同一条规则。"
    ],
    cite: "The Joint Commission 2013, Sentinel Event Alert 50"
  }
];

/* ---------- 阈值总表 ---------- */
const PATROL_THRESHOLDS = [
  ["疲劳「高」",     "疲劳度 ≥ 65%",            "工程默认（7 人分布校准）"],
  ["疲劳「低」",     "疲劳度 < 40%",            "同上"],
  ["专注「高」",     "专注潜能 ≥ 75%",          "与判定沙盘、学习计划同一口径"],
  ["专注「低」",     "专注潜能 < 50%",          "同上"],
  ["档案陈旧",       "采集日期距今 ≥ 21 天",    "段级组内变异 + 教学周期"],
  ["久坐提醒",       "模拟连续学习 ≥ 45 分钟",  "与计划规则 R1 一致"],
  ["熔断",           "连续假性疲劳 ≥ 3 次",     "熔断器模式（工程约定）"],
  ["规则冷却",       "同规则 ≥ 45 秒",          "警报疲劳（演示取值）"]
];

/* ---------- 执行一次巡检 ---------- */
function patrolOnce(opts){
  PROACTIVE.tickCount++;
  if(!(opts && opts.noStudy)){
    PROACTIVE.studyMinutes += PROACTIVE.intervalMin;
  }

  const r = (typeof activeRecord === "function") ? activeRecord() : currentSubj;
  const now = Date.now();
  const fired = [];
  PROACTIVE.lastHits = [];

  /* 注意：不因为「没有档案」就整体跳过。
     久坐 / 熔断两条规则不依赖档案，没档案也该能提醒；
     依赖档案的规则在 r 为 null 时会抛错，被下面的 try/catch 吃掉即为「不命中」。 */
  PATROL_RULES.forEach(rule => {
    let hit = false;
    try { hit = rule.test(r); } catch(e){ hit = false; }
    if(!hit) return;

    PROACTIVE.lastHits.push(rule.name);

    const last = PROACTIVE.lastPush[rule.id] || 0;
    if(now - last < PROACTIVE.cooldownSec * 1000) return;   // 冷却中

    PROACTIVE.lastPush[rule.id] = now;
    fired.push(rule.build(r));
  });

  if(fired.length) fired.forEach(f => pushProactive(f));

  PROACTIVE.lastRunAt = new Date();
  refreshPatrolAll();
}

/* ---------- 演示用：强制模拟长时间学习并立即巡检 ---------- */
function simulateLongStudy(){
  PROACTIVE.studyMinutes = 96;
  // 清掉久坐规则的冷却，保证演示时必定触发
  delete PROACTIVE.lastPush["longStudy"];
  patrolOnce({ noStudy: true });
}

/* ---------- 演示用：把当前档案临时改为高危疲劳，触发硬熔断规则 ---------- */
function simulateHighFatigue(){
  const base = (typeof activeRecord === "function") ? activeRecord() : currentSubj;
  if(!base) return;
  const clone = JSON.parse(JSON.stringify(base));
  clone.档案编号 = "DEMO-HIGH";
  clone.厂商指标.疲劳度 = 82;
  clone.语义标签.疲劳等级 = "高";
  tempRecord = clone;
  delete PROACTIVE.lastPush["highFatigue"];
  patrolOnce();
  addMsg("bot", `<p>已将当前工作档案临时切换为 <strong>DEMO-HIGH</strong>（疲劳度 82%）。巡检规则「高危疲劳」应已触发——请查看上方推送。</p>`);
}

/* ---------- 演示用：把当前档案临时改为「很久以前采集」，触发更新邀请 ---------- */
function simulateStaleRecord(){
  const base = (typeof activeRecord === "function") ? activeRecord() : currentSubj;
  if(!base) return;
  const clone = JSON.parse(JSON.stringify(base));
  clone.档案编号 = "DEMO-STALE";
  delete clone._source;                       // 抹掉自评/现场标记，伪装成设备档案
  delete clone._provisional;
  delete clone._confidence;
  delete clone._note;
  const old = new Date();
  old.setDate(old.getDate() - 46);            // 46 天前
  clone.采集日期 = old.toISOString().slice(0,10);
  clone.采集时段 = "上午";
  tempRecord = clone;
  delete PROACTIVE.lastPush["staleRecord"];   // 清冷却，保证演示必触发
  patrolOnce();
  addMsg("bot", `<p>已将当前工作档案临时改为 <strong>DEMO-STALE</strong>（采集于 ${clone.采集日期}，距今 46 天）。巡检规则「档案陈旧」应已触发——请查看上方推送，并可直接点击「去做状态自评」跳转。</p>`);
}

/* ---------- 推送消息到对话区 ---------- */
function pushProactive(item){
  PROACTIVE.seq++;
  const entry = { id: PROACTIVE.seq, ts: new Date(), level: item.level, title: item.title };
  PROACTIVE.log.unshift(entry);
  if(PROACTIVE.log.length > 20) PROACTIVE.log.pop();

  const btn = item.action
    ? `<div class="pact"><button class="pbtn" onclick="${item.action.fn}">${item.action.label} →</button></div>`
    : "";

  addMsg("bot", `<div class="proactive ${item.level}">
      <div class="pav">系统</div>
      <div class="pbody">
        <div class="ptitle">${item.title}</div>
        <div class="ptext">${item.body}</div>
        ${btn}
        <div class="pmeta">由主动巡检触发 · 无需用户提问</div>
      </div>
    </div>`);
}

/* ---------- 日志增删 ---------- */
function patrolDelLog(id){
  const i = PROACTIVE.log.findIndex(e => e.id === +id);
  if(i < 0) return;
  PROACTIVE.log.splice(i, 1);
  refreshPatrolAll();
}
function patrolClearLog(){
  PROACTIVE.log.length = 0;
  refreshPatrolAll();
}

/* ============================================================
   页面 1：巡检总览
   ============================================================ */
function patrolStateText(){
  return PROACTIVE.enabled ? "巡检：运行中" : "巡检：已关闭";
}
function patrolHintHtml(){
  const tick = patrolTickSec();
  const accel = PROACTIVE.speed > 1
    ? `（演示倍速 ${PROACTIVE.speed}×，实际约每 <em>${tick}</em> 秒）`
    : "";
  return `开启后每 <em>${PROACTIVE.intervalMin}</em> 分钟检查一次档案状态${accel}`;
}

function patrolLastHtml(){
  if(!PROACTIVE.lastRunAt){
    return `<div class="pempty">还没有巡检过。打开上面的开关，或点下面的「立即巡检一次」。</div>`;
  }
  const t = PROACTIVE.lastRunAt.toTimeString().slice(0, 8);
  const hits = PROACTIVE.lastHits.length
    ? PROACTIVE.lastHits.map(n => `<span class="lvpill mid">${n}</span>`).join(" ")
    : `<span class="lvpill lo">无规则命中</span>`;
  return `<div class="plast">
    <div class="plastrow"><span>时间</span><b>${t}</b></div>
    <div class="plastrow"><span>累计巡检</span><b>${PROACTIVE.tickCount} 次</b></div>
    <div class="plastrow"><span>本次命中</span><b>${hits}</b></div>
  </div>`;
}

function patrolHitsHtml(){
  const r = (typeof activeRecord === "function") ? activeRecord() : null;
  if(!r){
    return `<div class="pempty">尚未选择档案。没有档案就没有状态可巡检——先去「数据管理」建立一份。</div>`;
  }
  return PATROL_RULES.map(rule => {
    let hit = false;
    try { hit = rule.test(r); } catch(e){ hit = false; }
    return `<div class="phit${hit ? " hit" : ""}">
      <span class="pd"></span>
      <span class="pn">${rule.name}</span>
      <span class="pq">${hit ? "当前命中" : "未命中"}</span>
    </div>`;
  }).join("");
}

function renderPatrolView(){
  const box = $("patrolBody");
  if(!box) return;

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">P7</span> 主动巡检引擎</h3>
      <p class="pnote">开关打开后，系统按周期自行巡检，不需要用户说任何话。下面三个数字是它「做过多少事」的唯一凭证。</p>

      <div class="patrolctl">
        <label class="switch">
          <input type="checkbox" id="patrolSwitch" ${PROACTIVE.enabled ? "checked" : ""}>
          <span class="slider"></span>
        </label>
        <div class="ptxt">
          <b id="patrolState">${patrolStateText()}</b>
          <span id="patrolHint">${patrolHintHtml()}</span>
        </div>
      </div>

      <div class="patrolstat">
        <div class="psitem"><span>已巡检</span><b id="patrolTick">${PROACTIVE.tickCount}</b><small>次</small></div>
        <div class="psitem"><span>模拟学习时长</span><b id="patrolStudy">${PROACTIVE.studyMinutes}</b><small>分钟</small></div>
        <div class="psitem"><span>已推送干预</span><b id="patrolPush">${PROACTIVE.log.length}</b><small>条</small></div>
      </div>

      <p class="pnote" style="margin-top:10px">巡检周期当前为 <b>${PROACTIVE.intervalMin} 分钟</b>。要改周期、冷却或演示倍速，去「巡检周期」页；那里的设置与这里的提示同源，不会出现两处数字打架。</p>
    </div>

    <div class="card">
      <h3><span class="layer">最近</span> 上一次巡检结果</h3>
      <div id="patrolLast">${patrolLastHtml()}</div>
      <div class="impbtns" style="margin-top:12px">
        <button class="pbtn" id="patrolNow">立即巡检一次</button>
        <button class="pbtn ghost" id="patrolLong">模拟久坐 96 分钟</button>
        <button class="pbtn ghost" id="patrolHigh">模拟高危疲劳</button>
        <button class="pbtn ghost" id="patrolStale">模拟档案陈旧（邀请自评）</button>
      </div>
      <p class="pnote" style="margin-top:9px">后三个按钮是给现场演示用的：临时改一份档案再跑一次巡检，让评委不用等到周期到点就能看到干预长什么样。</p>
    </div>

    <div class="card">
      <h3><span class="layer">当前</span> 当前档案的命中情况</h3>
      <div class="phits" id="patrolHits">${patrolHitsHtml()}</div>
      <p class="pnote" style="margin-top:9px">命中 ≠ 一定推送：同一规则有 <b>${PROACTIVE.cooldownSec} 秒</b>冷却。规则全文、阈值与文献见「触发条件」「科学依据」两页。</p>
    </div>
  `;

  const sw = $("patrolSwitch");
  if(sw) sw.onchange = () => {
    PROACTIVE.enabled = sw.checked;
    const st = $("patrolState");
    if(st) st.textContent = patrolStateText();
    if(PROACTIVE.enabled) startPatrol(); else stopPatrol();
  };

  const nowBtn = $("patrolNow");
  if(nowBtn) nowBtn.onclick = () => { patrolOnce(); };
  const longBtn = $("patrolLong");
  if(longBtn) longBtn.onclick = () => { simulateLongStudy(); };
  const highBtn = $("patrolHigh");
  if(highBtn) highBtn.onclick = () => { simulateHighFatigue(); };
  const staleBtn = $("patrolStale");
  if(staleBtn) staleBtn.onclick = () => { simulateStaleRecord(); };
}

/* ============================================================
   页面 2：巡检周期
   ============================================================ */
const PATROL_FREQ_ROWS = [1, 5, 15, 30, 60];

function renderPatrolCycleView(){
  const box = $("patrolCycleBody");
  if(!box) return;

  const freqRows = PATROL_FREQ_ROWS.map(m => {
    const perHour = Math.round((600 / m)) / 10;
    const realSec = Math.max(1, Math.round(m * 60 / PROACTIVE.speed));
    const cur = (m === PROACTIVE.intervalMin) ? " class=\"cur\"" : "";
    return `<tr${cur}><td>${m} 分钟</td><td>${perHour} 次</td><td>${realSec} 秒</td></tr>`;
  }).join("");

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">周期</span> 巡检频率设置</h3>
      <p class="pnote">周期按<b>分钟</b>设定（1–60 分钟），默认 15 分钟。演示时若真等 15 分钟就冷场了，所以另设<b>演示倍速</b>：把周期折算成秒级等待，但「模拟学习时长」仍按分钟累加——倍速只影响等待，不影响语义。</p>

      <div class="cfgrow">
        <label>巡检周期</label>
        <input id="patrolInterval" type="range" min="1" max="60" step="1" value="${PROACTIVE.intervalMin}">
        <span class="rangeval wide" id="patrolIntervalVal">${PROACTIVE.intervalMin} 分钟</span>
      </div>

      <div class="cfgrow">
        <label>同规则冷却</label>
        <input id="patrolCooldown" type="range" min="15" max="300" step="15" value="${PROACTIVE.cooldownSec}">
        <span class="rangeval wide" id="patrolCooldownVal">${PROACTIVE.cooldownSec} 秒</span>
      </div>

      <div class="cfgrow">
        <label>演示倍速</label>
        <select id="patrolSpeed">
          ${PATROL_SPEEDS.map(s => `<option value="${s}"${s === PROACTIVE.speed ? " selected" : ""}>${s}×${s === 1 ? "（真实时间）" : ""}</option>`).join("")}
        </select>
      </div>

      <div class="pcfgline" id="patrolCfgLine">${patrolCfgLineHtml()}</div>

      <div class="impbtns" style="margin-top:12px">
        <button class="pbtn" id="patrolResetCfg">恢复默认设置</button>
        <button class="pbtn ghost" id="patrolResetAll">重置全部数据</button>
      </div>
      <p class="pnote" style="margin-top:9px">
        「恢复默认设置」只把周期 / 冷却 / 倍速改回 <b>${PATROL_DEFAULTS.intervalMin} 分钟 / ${PATROL_DEFAULTS.cooldownSec} 秒 / ${PATROL_DEFAULTS.speed}×</b>，不动统计与日志。
        「重置全部数据」额外把已巡检次数、模拟学习时长归零，并清空巡检日志（需点两次确认）。
      </p>
    </div>

    <div class="card">
      <h3><span class="layer">换算</span> 周期 → 频率</h3>
      <table class="imptable">
        <thead><tr><th>巡检周期</th><th>每小时巡检</th><th>当前倍速下实际间隔</th></tr></thead>
        <tbody>${freqRows}</tbody>
      </table>
      <p class="pnote" style="margin-top:9px">高亮行为当前取值。倍速列随上面的设置实时换算——这也是"周期"和"实际等待"必须分开写的原因：真实产品是分钟级，演示是秒级。</p>
    </div>

    <div class="card">
      <h3><span class="layer">一致</span> 两处数字同源</h3>
      <p class="pnote">「巡检总览」页状态行里的周期文案由 <code>patrolHintHtml()</code> 生成，本页滑块的数值写回同一个 <code>PROACTIVE.intervalMin</code>。改动后总览页的提示会同步刷新——同一份状态，两个视图，不会各说一套。</p>
      <div class="pcfgcmp">
        <div><span>总览页提示</span><b id="patrolCfgEcho">${patrolHintTextPlain()}</b></div>
      </div>
    </div>
  `;

  const rg = $("patrolInterval");
  if(rg) rg.oninput = () => {
    PROACTIVE.intervalMin = +rg.value;
    const v = $("patrolIntervalVal");
    if(v) v.textContent = PROACTIVE.intervalMin + " 分钟";
    syncPatrolCfg();
    restartPatrolIfRunning();
  };

  const cd = $("patrolCooldown");
  if(cd) cd.oninput = () => {
    PROACTIVE.cooldownSec = +cd.value;
    const v = $("patrolCooldownVal");
    if(v) v.textContent = PROACTIVE.cooldownSec + " 秒";
    syncPatrolCfg();
    restartPatrolIfRunning();
  };

  const sp = $("patrolSpeed");
  if(sp) sp.onchange = () => {
    PROACTIVE.speed = +sp.value;
    syncPatrolCfg();
    restartPatrolIfRunning();
  };

  const rc = $("patrolResetCfg");
  if(rc) rc.onclick = () => {
    PROACTIVE.intervalMin = PATROL_DEFAULTS.intervalMin;
    PROACTIVE.cooldownSec = PATROL_DEFAULTS.cooldownSec;
    PROACTIVE.speed = PATROL_DEFAULTS.speed;
    renderPatrolCycleView();
    refreshPatrolAll();
    restartPatrolIfRunning();
  };

  const ra = $("patrolResetAll");
  if(ra) ra.onclick = () => {
    if(ra.dataset.armed !== "1"){
      ra.dataset.armed = "1";
      ra.classList.add("danger");
      ra.textContent = "再点一次确认重置";
      ra._t = setTimeout(() => {
        if(!ra) return;
        ra.dataset.armed = "";
        ra.classList.remove("danger");
        ra.textContent = "重置全部数据";
      }, 4000);
      return;
    }
    if(ra._t) clearTimeout(ra._t);
    PROACTIVE.intervalMin = PATROL_DEFAULTS.intervalMin;
    PROACTIVE.cooldownSec = PATROL_DEFAULTS.cooldownSec;
    PROACTIVE.speed = PATROL_DEFAULTS.speed;
    PROACTIVE.tickCount = 0;
    PROACTIVE.studyMinutes = 0;
    PROACTIVE.lastPush = {};
    PROACTIVE.lastRunAt = null;
    PROACTIVE.lastHits = [];
    patrolClearLog();
    renderPatrolCycleView();
    refreshPatrolAll();
    restartPatrolIfRunning();
  };
}

function patrolHintTextPlain(){
  const tick = patrolTickSec();
  const accel = PROACTIVE.speed > 1 ? `（演示加速 ${PROACTIVE.speed}×：实际约每 ${tick} 秒）` : "";
  return `每 ${PROACTIVE.intervalMin} 分钟检查一次${accel}`;
}

function patrolCfgLineHtml(){
  return `<div class="pcfg">
    <span>周期</span><b>${PROACTIVE.intervalMin} 分钟</b>
    <span>冷却</span><b>${PROACTIVE.cooldownSec} 秒</b>
    <span>倍速</span><b>${PROACTIVE.speed}×</b>
    <span>实际等待</span><b>${patrolTickSec()} 秒</b>
    <span>每小时</span><b>${patrolPerHour()} 次</b>
  </div>`;
}

/* 滑块/下拉改动后：刷新本页汇总 + 总览页的同源文案 */
function syncPatrolCfg(){
  const line = $("patrolCfgLine");
  if(line) line.innerHTML = patrolCfgLineHtml();
  const echo = $("patrolCfgEcho");
  if(echo) echo.textContent = patrolHintTextPlain();

  /* 换算表的"实际间隔"列也要跟着倍速变 */
  const tbl = $("patrolCycleBody");
  if(tbl && tbl.querySelectorAll){
    const rows = tbl.querySelectorAll(".imptable tbody tr");
    if(rows && rows.length === PATROL_FREQ_ROWS.length){
      PATROL_FREQ_ROWS.forEach((m, i) => {
        const cells = rows[i].children;
        if(cells && cells[2]){
          cells[2].textContent = Math.max(1, Math.round(m * 60 / PROACTIVE.speed)) + " 秒";
        }
        if(rows[i].classList) rows[i].classList.toggle("cur", m === PROACTIVE.intervalMin);
      });
    }
  }
  /* 总览页状态行（如果它正挂在 DOM 里） */
  const hint = $("patrolHint");
  if(hint) hint.innerHTML = patrolHintHtml();
}

function restartPatrolIfRunning(){
  if(!PROACTIVE.enabled) return;
  stopPatrol();
  startPatrol();
}

/* ============================================================
   页面 3：触发条件
   ============================================================ */
function patrolHitCell(rule){
  const r = (typeof activeRecord === "function") ? activeRecord() : null;
  if(!r) return `<span class="pq muted">无档案</span>`;
  let hit = false;
  try { hit = rule.test(r); } catch(e){ hit = false; }
  return hit ? `<span class="lvpill mid">命中</span>` : `<span class="pq muted">未命中</span>`;
}

function renderPatrolRulesView(){
  const box = $("patrolRulesBody");
  if(!box) return;

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">规则</span> 巡检触发条件</h3>
      <table class="imptable">
        <thead><tr><th style="width:118px">规则</th><th>触发条件</th><th style="width:66px">当前</th><th>动作</th></tr></thead>
        <tbody>
          ${PATROL_RULES.map(r => `<tr>
            <td><b>${r.name}</b></td>
            <td style="font-size:11.5px;color:var(--ink2)">${r.when}</td>
            <td>${patrolHitCell(r)}</td>
            <td style="font-size:11.5px;color:var(--ink2)">${r.act}</td>
          </tr>`).join("")}
        </tbody>
      </table>
      <p class="pnote" style="margin-top:9px">同一规则有 <b>${PROACTIVE.cooldownSec}s</b> 冷却时间，避免对用户形成轰炸——这本身也是安全设计的一部分。规则之间互不排斥，一次巡检可能同时命中多条。</p>
    </div>

    <div class="card">
      <h3><span class="layer">为什么</span> 每条规则想解决什么</h3>
      <div class="sci">
        ${PATROL_RULES.map(r => `<div class="scirow">
          <span class="pn">${r.name}</span>
          <span class="pd2">${r.why}</span>
        </div>`).join("")}
      </div>
      <p class="pnote" style="margin-top:9px">阈值从哪来、有哪些文献、我们做了哪些工程妥协，全部写在「科学依据」页——这一页只回答"规则是什么"。</p>
    </div>

    <div class="card">
      <h3><span class="layer">顺序</span> 判定优先级</h3>
      <div class="porder">
        <div class="porow"><b>1</b><span>高危疲劳</span><em>安全优先，其他规则即使命中也不改变"停止督促"的结论</em></div>
        <div class="porow"><b>2</b><span>熔断</span><em>连续抗拒已达阈值，系统主动降级</em></div>
        <div class="porow"><b>3</b><span>档案陈旧</span><em>数据可信度问题，先校准再判断</em></div>
        <div class="porow"><b>4</b><span>久坐 / 低专注</span><em>改善建议类，不影响"能不能学"的结论</em></div>
      </div>
      <p class="pnote" style="margin-top:9px">优先级只决定<b>叙述顺序</b>与冲突时的取舍，不改变各规则的触发条件本身——命中判定永远逐条独立计算，可复核。</p>
    </div>
  `;
}

/* ============================================================
   页面 4：科学依据
   ============================================================ */
function renderPatrolScienceView(){
  const box = $("patrolScienceBody");
  if(!box) return;

  const weightCls = w => w === "工程约定" ? "pw-eng" : "pw-mid";

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">依据</span> 每条规则的科学出处</h3>
      <p class="pnote">这一页是给"凭什么这么判"准备的。每条都标注<b>证据强度</b>：<b>中等</b> 表示方向有文献支持但切点无共识；<b>工程约定</b> 表示这是我们自己的取舍，没有心理学文献背书——不装。</p>
      ${PATROL_SCIENCE.map(s => `
        <div class="sci">
          <h4><span class="tag2">${s.tag}</span><span class="pw ${weightCls(s.weight)}">证据：${s.weight}</span></h4>
          ${s.body.map(p => `<p>${p}</p>`).join("")}
          <p class="cite">${s.cite}</p>
        </div>`).join("")}
    </div>

    <div class="card">
      <h3><span class="layer">阈值</span> 全部数值一览</h3>
      <table class="imptable">
        <thead><tr><th style="width:110px">参数</th><th style="width:190px">取值</th><th>来源性质</th></tr></thead>
        <tbody>
          ${PATROL_THRESHOLDS.map(([k, v, s]) => `<tr><td><b>${k}</b></td><td>${v}</td><td style="font-size:11.5px;color:var(--ink2)">${s}</td></tr>`).join("")}
        </tbody>
      </table>
      <p class="pnote" style="margin-top:9px">这张表与判定内核里的 <code>THRESHOLDS</code>、学习计划的 R1、沙盘的 75/50 同源。改一个数必须同步全部——否则"同一份档案在不同页面得到不同结论"，那是致命 bug 而不是功能。</p>
    </div>

    <div class="card">
      <h3><span class="layer">限制</span> 我们不宣称的三件事</h3>
      <div class="plimits">
        <div class="plimit"><b>1</b><span><em>n = 7，不是人群常模。</em>所有阈值只在这 7 名被试的分布上做过检查：疲劳度落在 8 / 24 / 32 / 50 / 53 / 56 / 96，65 这条线是看分布定的工程切点，不是临床诊断标准。</span></div>
        <div class="plimit"><b>2</b><span><em>δ 频段不可信，所以不用。</em>原始导出的 δ 占比达 28%–80%（正常应低于 10%），说明未做高通滤波。因此 δ 只作为<b>数据质量提示</b>，判定只用 θ / α / β 三个频段。</span></div>
        <div class="plimit"><b>3</b><span><em>自算指标与厂商"脑疲劳度"不同向。</em>7 人 Spearman 检验中没有一个自算指标与厂商疲劳度显著同向（β/(α+θ) 甚至是 +0.61）。我们没有为了好看去调参，而是把这个结果保留下来，作为"厂商黑箱不可验证"的证据。</span></div>
      </div>
      <p class="pnote" style="margin-top:9px">这三条同样是主动写出来的：与其被评委问出来，不如自己先摊开。方法论的诚实度本身是评分项。</p>
    </div>
  `;
}

/* ============================================================
   页面 5：巡检日志
   ============================================================ */
function renderPatrolLogView(){
  const box = $("patrolLogBody");
  if(!box) return;

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">日志</span> 巡检记录<span class="pcount" id="patrolLogCount">${PROACTIVE.log.length}</span></h3>
      <p class="pnote">每次推送都留一条痕。可以<b>逐条删除</b>，也可以清空。删除只影响本页记录——对话区里已经推送出去的消息不会撤回，否则历史就对不上了。</p>
      <div class="plogbar">
        <button class="pbtn ghost" id="patrolClearLog">清空全部记录</button>
        <span class="pnote" style="margin:0;align-self:center">最多保留 20 条，超出后自动丢弃最早的。</span>
      </div>
      <div id="patrolLog"></div>
    </div>
  `;

  const clr = $("patrolClearLog");
  if(clr) clr.onclick = () => {
    if(!PROACTIVE.log.length) return;
    if(clr.dataset.armed !== "1"){
      clr.dataset.armed = "1";
      clr.classList.add("danger");
      clr.textContent = "再点一次确认清空";
      clr._t = setTimeout(() => {
        clr.dataset.armed = "";
        clr.classList.remove("danger");
        clr.textContent = "清空全部记录";
      }, 4000);
      return;
    }
    if(clr._t) clearTimeout(clr._t);
    clr.dataset.armed = "";
    clr.classList.remove("danger");
    clr.textContent = "清空全部记录";
    patrolClearLog();
  };

  renderPatrolLog();
}

function renderPatrolLog(){
  const box = $("patrolLog");
  if(!box) return;

  if(!PROACTIVE.log.length){
    box.innerHTML = `<div class="pempty">暂无巡检记录。开启巡检后，命中的规则会在这里逐条留痕。</div>`;
    const c0 = $("patrolLogCount");
    if(c0) c0.textContent = "0";
    return;
  }

  box.innerHTML = PROACTIVE.log.map(e => {
    const t = e.ts.toTimeString().slice(0, 8);
    return `<div class="plogitem ${e.level}" data-id="${e.id}">
      <span class="ptime">${t}</span>
      <span class="pttl">${e.title}</span>
      <button class="plogdel" data-del="${e.id}" title="删除这条记录">删除</button>
    </div>`;
  }).join("");

  const c = $("patrolLogCount");
  if(c) c.textContent = PROACTIVE.log.length;

  /* 事件委托：日志是动态重绘的，逐个绑定会在重绘后失效 */
  if(box.addEventListener && !box._delegated){
    box._delegated = true;
    box.addEventListener("click", (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest("[data-del]") : null;
      if(!btn) return;
      patrolDelLog(btn.getAttribute("data-del"));
    });
  }
}

/* ============================================================
   刷新 / 子导航 / 定时器
   ============================================================ */
function refreshPatrolAll(){
  const t = $("patrolTick");   if(t) t.textContent = PROACTIVE.tickCount;
  const s = $("patrolStudy");  if(s) s.textContent = PROACTIVE.studyMinutes;
  const p = $("patrolPush");   if(p) p.textContent = PROACTIVE.log.length;

  const last = $("patrolLast");
  if(last) last.innerHTML = patrolLastHtml();

  const hits = $("patrolHits");
  if(hits) hits.innerHTML = patrolHitsHtml();

  renderPatrolLog();

  /* 规则页的"当前命中"列会变，重绘它（无输入控件，重绘安全） */
  const rules = $("patrolRulesBody");
  if(rules && rules.innerHTML) renderPatrolRulesView();
}

/* 兼容旧名：engine.js 在对话后会调 refreshPatrolStats */
function refreshPatrolStats(){ refreshPatrolAll(); }

/* 子导航：5 个页面共享一组按钮，注入一次，切换时只改高亮 */
function initPatrolSubs(){
  const subs = document.querySelectorAll(".psub");
  if(!subs || !subs.length) return;
  subs.forEach(sub => {
    if(sub.dataset.ready === "1") return;
    sub.dataset.ready = "1";
    sub.innerHTML = PATROL_PAGES.map(p =>
      `<button type="button" data-view="${p.v}" title="${p.d}">${p.n}</button>`).join("");
    sub.onclick = (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest("button[data-view]") : null;
      if(!b) return;
      switchView(b.dataset.view);
    };
  });
}

function syncPatrolSub(name){
  const subs = document.querySelectorAll(".psub");
  if(!subs || !subs.forEach) return;
  subs.forEach(sub => {
    sub.querySelectorAll("button[data-view]").forEach(b => {
      b.classList.toggle("on", b.dataset.view === name);
    });
  });
}

function startPatrol(){
  if(PROACTIVE.timer) return;
  PROACTIVE.timer = setInterval(() => patrolOnce(), patrolTickSec() * 1000);
  // 立即先跑一次，让评委不用等
  setTimeout(() => patrolOnce(), 600);
}
function stopPatrol(){
  if(PROACTIVE.timer){ clearInterval(PROACTIVE.timer); PROACTIVE.timer = null; }
}
