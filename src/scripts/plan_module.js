/* ============================================================================
   F5 · 学习计划评审
   用户自由说一段计划 → 解析成结构化 → 对照四条规则评估 → 给出改造版
   设计约束：
     1. 改造必须从用户原计划改出来，每处改动标注理由（否则就是发模板）
     2. 判断用当前档案的疲劳/特质，不是通用建议
     3. 允许用户坚持原计划（与「用户主权」一致）
   ============================================================================ */

/* ---------- 头像（与 engine.js 的 addMsg 保持一致） ---------- */
const BOT_AV = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M12 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M12 11v8"/><path d="M8 19h8"/></svg>`;

/* ---------- 任务词典：关键词 → 名称 / 认知负荷(1-3) / 类型 ---------- */
const PLAN_TASKS = [
  { re: /(数学|高数|线代|线性代数|概率|微积分|数分|统计)/, name: "数学", load: 3, kind: "逻辑推理" },
  { re: /(物理|化学|电路|力学|专业课|工科)/, name: "专业课", load: 3, kind: "逻辑推理" },
  { re: /(论文|写作|作文|报告|开题|综述)/, name: "写作", load: 3, kind: "创造性产出" },
  { re: /(编程|代码|算法|刷题|leetcode|项目)/i, name: "编程", load: 3, kind: "逻辑推理" },
  { re: /(英语|听力|文献|阅读|翻译)/, name: "英语阅读", load: 2, kind: "语言理解" },
  { re: /(单词|词汇|背诵|记忆|默写|背书)/, name: "背诵", load: 1, kind: "机械记忆" },
  { re: /(抄写|整理|归档|誊写|笔记)/, name: "整理笔记", load: 1, kind: "机械记忆" },
  { re: /(复习|预习|复盘|总结|回顾)/, name: "复习", load: 2, kind: "回顾巩固" },
  { re: /(做题|卷子|练习|习题|测验)/, name: "做题", load: 2, kind: "练习巩固" }
];

/* 神经特质 → 擅长的任务类型 */
const TRAIT_FIT = {
  "Beta主导型": ["逻辑推理", "练习巩固"],
  "Alpha主导型": ["创造性产出", "语言理解"],
  "Theta主导型": ["机械记忆", "回顾巩固", "练习巩固"],
  "均衡型": ["逻辑推理", "语言理解", "练习巩固"]
};

/* ---------- 时段质量：给定小时与特质，返回 0.5–1.0 ---------- */
function slotQuality(hour, trait){
  const h = ((hour % 24) + 24) % 24;
  if(trait === "Beta主导型"){
    if(h >= 8 && h < 12) return 1.0;
    if(h >= 14 && h < 17) return 0.85;
    if(h >= 19 && h < 22) return 0.7;
    return 0.5;
  }
  if(trait === "Alpha主导型"){
    if(h >= 9 && h < 12) return 0.95;
    if(h >= 14 && h < 17) return 0.9;
    if(h >= 19 && h < 22) return 0.8;
    return 0.5;
  }
  if(trait === "Theta主导型"){
    if(h >= 10 && h < 12) return 0.85;
    if(h >= 14 && h < 18) return 0.95;
    if(h >= 19 && h < 23) return 0.95;
    return 0.5;
  }
  if(h >= 9 && h < 12) return 0.95;
  if(h >= 14 && h < 17) return 0.9;
  if(h >= 19 && h < 21) return 0.8;
  return 0.55;
}

/* ---------- 疲劳 → 可承受时长 / 休息间隔 ---------- */
function planCapacity(r){
  const lv = (r.语义标签 || {}).疲劳等级;
  if(lv === "高") return { hours: 1, brk: 30, why: "当前疲劳处于高位" };
  if(lv === "中") return { hours: 3, brk: 60, why: "当前疲劳中等" };
  return { hours: 4, brk: 90, why: "当前疲劳较低" };
}

/* ---------- 时间：把「7点」按语境补成 24 小时制 ---------- */
function planHour(rawH, text){
  let h = parseInt(rawH, 10);
  if(isNaN(h)) return null;
  const eve = /(晚上|今晚|傍晚|夜里|夜间)/.test(text);
  const aft = /(下午|午后)/.test(text);
  const mor = /(上午|早上|早晨|清晨)/.test(text);
  if(eve || aft){ if(h < 12) h += 12; }
  else if(mor){ if(h === 12) h = 0; }
  else if(h >= 6 && h <= 11){ h += 12; }   // 无前缀且落在 6–11 → 按晚上理解
  return h % 24;
}

/* ---------- 解析计划文本 ---------- */
function parsePlan(text){
  const t = String(text || "").trim();
  if(!t) return null;

  // 时间段：「7点到11点」「19:00-22:00」「8点半到10点」
  const rangeRe = /(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点半?)?\s*[-到至~—–]\s*(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点半?)?/;
  const m = t.match(rangeRe);
  let startH = null, startM = 0, endH = null, endM = 0;
  if(m){
    startH = planHour(m[1], t);
    startM = m[2] ? parseInt(m[2], 10) : (/点半/.test(t) ? 30 : 0);
    endH = planHour(m[3], t);
    endM = m[4] ? parseInt(m[4], 10) : 0;
  } else {
    const one = t.match(/(\d{1,2})\s*[:：点]\s*(\d{1,2})?/);
    if(one) startH = planHour(one[1], t);
  }

  // 时长：「4小时」「90分钟」「两个半小时」
  let durMin = null;
  const hm = t.match(/(\d+(?:\.\d+)?)\s*(?:个)?\s*(小时|h|钟头|分钟|min)/i);
  if(hm){
    const v = parseFloat(hm[1]);
    durMin = /分钟|min/i.test(hm[2]) ? Math.round(v) : Math.round(v * 60);
  }
  if(!durMin && startH !== null && endH !== null){
    let d = (endH * 60 + endM) - (startH * 60 + startM);
    if(d <= 0) d += 24 * 60;
    durMin = d;
  }

  // 任务：按分隔符切段，逐段匹配词典
  const segs = t.split(/[，,、；;。\n]|然后|接着|之后|再/).map(s => s.trim()).filter(Boolean);
  const items = [];
  segs.forEach(seg => {
    // 跳过纯时间描述
    let hit = null;
    for(const tk of PLAN_TASKS){ if(tk.re.test(seg)){ hit = tk; break; } }
    if(hit){
      if(!items.some(x => x.name === hit.name)){
        items.push({ name: hit.name, load: hit.load, kind: hit.kind, raw: seg });
      }
    }
  });

  const hasBreak = /(休息|歇|break|放松一下)/i.test(t);
  const hasPlanWord = /(计划|打算|准备|安排|想要|我要|今晚|今天)/.test(t);

  // 置信度：必须有明确时间 + 至少一个任务
  if(startH === null || items.length === 0) return null;
  if(durMin === null) durMin = 120;

  return {
    raw: t,
    startH, startM,
    endH, endM,
    durMin,
    items,
    hasBreak,
    hasPlanWord,
    end: (startH * 60 + startM + durMin) % (24 * 60)
  };
}

function fmtHM(min){
  const m = ((min % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}

/* ---------- 评估：四条规则 ---------- */
function evaluatePlan(plan, r){
  const t = r.语义标签 || {};
  const cap = planCapacity(r);
  const trait = t.神经特质 || "均衡型";
  const issues = [];
  const passes = [];

  const totalH = plan.durMin / 60;
  const startMin = plan.startH * 60 + plan.startM;

  // 给每个任务排时段与质量分（按时长均分）
  const n = plan.items.length;
  const per = Math.floor(plan.durMin / n);
  let cursor = startMin;
  const items = plan.items.map((it, i) => {
    const dur = (i === n - 1) ? (startMin + plan.durMin - cursor) : per;
    const q = slotQuality(Math.floor(cursor / 60), trait);
    const row = Object.assign({}, it, { start: cursor, dur, q });
    cursor += dur;
    return row;
  });

  // R1 总时长 vs 疲劳
  if(totalH > cap.hours + 0.01){
    issues.push({
      id: "R1", tag: "时长超出承受线",
      detail: `你排了 ${totalH.toFixed(1)} 小时，而${cap.why}（${t.疲劳等级}），可承受约 ${cap.hours} 小时。`,
      weight: 3
    });
  } else {
    passes.push({ id: "R1", tag: "时长匹配", detail: `${totalH.toFixed(1)} 小时在可承受范围（${cap.hours} 小时）内。` });
  }

  // R2 休息
  const maxSeg = items.length > 1
    ? Math.max(...items.map(x => x.dur))
    : plan.durMin;
  if(!plan.hasBreak && plan.durMin > cap.brk){
    issues.push({
      id: "R2", tag: "缺少休息",
      detail: `连续 ${totalH.toFixed(1)} 小时没有休息。按你当前状态，建议每 ${cap.brk} 分钟休息 10 分钟。`,
      weight: 2
    });
  } else {
    passes.push({ id: "R2", tag: "休息安排合理", detail: "已包含休息，或总时长未超过单段上限。" });
  }

  // R3 顺序：高负荷是否落在低质量时段
  const maxLoad = Math.max(...items.map(x => x.load));
  const hi = items.filter(x => x.load === maxLoad);
  const lo = items.filter(x => x.load < maxLoad);
  if(lo.length){
    const avg = arr => arr.reduce((a, b) => a + b.q, 0) / arr.length;
    const hiQ = avg(hi), loQ = avg(lo);
    if(hiQ + 0.08 < loQ){
      const worst = hi.reduce((a, b) => a.q < b.q ? a : b);
      const best = lo.reduce((a, b) => a.q > b.q ? a : b);
      issues.push({
        id: "R3", tag: "顺序不理想",
        detail: `最吃力的「${worst.name}」被排在 ${fmtHM(worst.start)}（状态系数 ${worst.q.toFixed(2)}），而较轻松的「${best.name}」在 ${fmtHM(best.start)}（${best.q.toFixed(2)}）。`,
        weight: 2
      });
    } else {
      passes.push({ id: "R3", tag: "顺序合理", detail: "高负荷任务落在状态较好的时段。" });
    }
  }

  // R4 任务类型 vs 神经特质
  const fit = TRAIT_FIT[trait] || [];
  const matched = items.filter(x => fit.includes(x.kind));
  if(matched.length === 0 && items.length > 0){
    issues.push({
      id: "R4", tag: "与特质不匹配",
      detail: `你是 ${trait}，擅长${fit.join(" / ")}；这份计划全是${[...new Set(items.map(x => x.kind))].join(" / ")}。`,
      weight: 1
    });
  } else {
    passes.push({ id: "R4", tag: "类型匹配", detail: `${matched.length}/${items.length} 项落在你擅长的类型上。` });
  }

  // 总结论
  const w = issues.reduce((a, b) => a + b.weight, 0);
  let verdict, tone;
  if(w >= 5){ verdict = "不适合"; tone = "bad"; }
  else if(w >= 1){ verdict = "需要调整"; tone = "mid"; }
  else { verdict = "适合执行"; tone = "good"; }

  return { verdict, tone, issues, passes, items, cap, totalH, startMin };
}

/* ---------- 改造：缩短 → 重排 → 插休息 ---------- */
function revisePlan(plan, r, ev){
  const cap = ev.cap;
  const limitMin = Math.min(plan.durMin, cap.hours * 60);
  const segLimit = cap.brk;   // 单段上限 = 建议休息间隔
  const brk = 10;

  // 负荷高的排前面（同等负荷保持原顺序）
  const sorted = plan.items
    .map((it, i) => Object.assign({}, it, { _i: i }))
    .sort((a, b) => (b.load - a.load) || (a._i - b._i));

  const totalLoad = sorted.reduce((a, b) => a + b.load, 0) || 1;
  const budget = Math.max(30, Math.round(limitMin * 0.85));  // 预留休息占位

  // 排布：任务之间插休息；单段超过 segLimit 就切开再插休息
  const slots = [];
  sorted.forEach((it, idx) => {
    if(idx > 0) slots.push({ rest: true, dur: brk, name: "休息" });
    let remain = Math.max(25, Math.round(budget * it.load / totalLoad));
    let first = true;
    while(remain > 0){
      if(!first) slots.push({ rest: true, dur: brk, name: "休息" });
      const take = Math.min(segLimit, remain);
      slots.push({ name: it.name, load: it.load, dur: take });
      remain -= take;
      first = false;
    }
  });

  let sum = slots.reduce((a, b) => a + b.dur, 0);
  if(sum > limitMin){
    const k = limitMin / sum;
    slots.forEach(s2 => { s2.dur = Math.max(8, Math.round(s2.dur * k)); });
    sum = slots.reduce((a, b) => a + b.dur, 0);
  }

  let cursor = 0;
  const rows = slots.map(s2 => {
    const row = Object.assign({}, s2, { start: cursor });
    cursor += s2.dur;
    return row;
  });

  const changes = [];
  if(plan.durMin > limitMin + 1){
    changes.push(`总时长 ${(plan.durMin / 60).toFixed(1)}h → ${(sum / 60).toFixed(1)}h（按当前疲劳可承受线 ${cap.hours}h）`);
  }
  const origOrder = plan.items.map(x => x.name).join("→");
  const newOrder = sorted.map(x => x.name).join("→");
  if(origOrder !== newOrder){
    changes.push(`任务顺序 ${origOrder} → ${newOrder}（负荷高的提前）`);
  }
  const brkCount = rows.filter(x => x.rest).length;
  if(brkCount > 0){
    changes.push(plan.hasBreak
      ? `休息点按 ${segLimit} 分钟间隔重新分布（共 ${brkCount} 次，每次 ${brk} 分钟）`
      : `每 ${segLimit} 分钟插入 ${brk} 分钟休息（共 ${brkCount} 次）`);
  }

  return { limitMin, rows, changes, totalH: sum / 60, brkCount };
}

/* ---------- 渲染 ---------- */
function planVerdictBadge(v, tone){
  const cls = tone === "bad" ? "danger" : tone === "mid" ? "warn" : "ok";
  const icon = tone === "bad" ? "⛔" : tone === "mid" ? "⚠" : "✓";
  return `<div class="vbadge ${cls}"><span>${icon}</span>计划评审：${v}<span class="vd">${tone === "bad" ? "建议重排后再执行" : tone === "mid" ? "可执行，但有可优化处" : "与当前状态匹配"}</span></div>`;
}

function renderPlanConfirm(plan){
  const tasks = plan.items.map(x => x.name).join("，");
  const box = document.createElement("div");
  box.className = "msg bot";
  box.innerHTML = `<div class="av">${BOT_AV}</div><div class="bubble">
    <p>我理解你的计划是这样，先确认一下（可以直接改）：</p>
    <div class="pcbox">
      <div class="pcrow">
        <label>开始</label><input id="pcStart" value="${fmtHM(plan.startH * 60 + plan.startM)}">
        <label>结束</label><input id="pcEnd" value="${fmtHM(plan.end)}">
      </div>
      <div class="pcrow wide">
        <label>任务（按顺序，逗号分隔）</label>
        <input id="pcTasks" value="${tasks}">
      </div>
      <div class="pcbtns">
        <button class="pbtn" onclick="runPlanReview(this)">评审这份计划</button>
        <button class="pbtn ghost" onclick="this.closest('.msg').remove()">取消</button>
      </div>
    </div>
  </div>`;
  $("msgs").appendChild(box);
  $("msgs").scrollTop = $("msgs").scrollHeight;
}

function runPlanReview(btn){
  const root = btn.closest(".msg");
  const sTxt = ($("pcStart") || {}).value || "19:00";
  const eTxt = ($("pcEnd") || {}).value || "23:00";
  const tTxt = ($("pcTasks") || {}).value || "";

  const toMin = s => {
    const m = String(s).match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  };
  let a = toMin(sTxt), b = toMin(eTxt);
  if(a === null) a = 19 * 60;
  if(b === null) b = a + 120;
  if(b <= a) b += 1440;

  const items = String(tTxt).split(/[，,、;；]/).map(s => s.trim()).filter(Boolean).map(name => {
    let hit = null;
    for(const tk of PLAN_TASKS){ if(tk.re.test(name)){ hit = tk; break; } }
    return hit
      ? { name: hit.name, load: hit.load, kind: hit.kind, raw: name }
      : { name: name.slice(0, 10), load: 2, kind: "一般任务", raw: name };
  });

  if(!items.length){
    addMsg("bot", `<p>任务这一栏是空的，我至少需要一项任务才能评审。</p>`);
    return;
  }

  const plan = {
    raw: "",
    startH: Math.floor(a / 60), startM: a % 60,
    endH: Math.floor(b / 60), endM: b % 60,
    durMin: b - a,
    items,
    hasBreak: /(休息|歇)/.test(tTxt),
    hasPlanWord: true,
    end: b % 1440
  };

  if(root) root.remove();

  const r = activeRecord();
  const ev = evaluatePlan(plan, r);
  const rv = revisePlan(plan, r, ev);
  planCtxSet(plan, ev, rv, "review");   // 记住这份计划，后续"再短一点"能在它上面改

  // 原计划表
  const origRows = ev.items.map((x, i) => {
    const st = ev.startMin + ev.items.slice(0, i).reduce((a2, b2) => a2 + b2.dur, 0);
    return `<tr><td>${fmtHM(st)}</td><td>${x.name}</td><td>${x.load === 3 ? "高" : x.load === 2 ? "中" : "低"}</td><td>${x.q.toFixed(2)}</td></tr>`;
  }).join("");

  // 调整后表
  const newRows = rv.rows.map(x => {
    const cells = `<td>${fmtHM(ev.startMin + x.start)}–${fmtHM(ev.startMin + x.start + x.dur)}</td>`
                + `<td>${x.rest ? "休息" : x.name}</td><td>${x.dur} 分钟</td>`;
    return `<tr${x.rest ? ' class="prest"' : ""}>${cells}</tr>`;
  }).join("");

  const issuesHtml = ev.issues.length
    ? ev.issues.map(x => `<div class="pissue"><b>[${x.id}] ${x.tag}</b><span>${x.detail}</span></div>`).join("")
    : `<div class="pok">四条规则全部通过，这份计划可以按原样执行。</div>`;

  const changesHtml = rv.changes.length
    ? rv.changes.map(c => `<li>${c}</li>`).join("")
    : `<li>无需改动。</li>`;

  const headLine = ev.issues.length
    ? `${(plan.durMin / 60).toFixed(1)} 小时 · ${ev.issues.length} 处要改`
    : `${(plan.durMin / 60).toFixed(1)} 小时 · 四条规则全过`;
  const pts = ev.issues.length
    ? ev.issues.slice(0, 3).map(x => `<b>${x.tag}</b>　${x.detail}`)
    : ["<b>R1 时长</b>　在可承受范围内", "<b>R2 休息</b>　安排合理", "<b>R3/R4</b>　顺序与类型都对得上你的特质"];
  const footPlan = `按 ${r.姓名 || r.档案编号} 的档案评：疲劳 ${r.厂商指标.疲劳度}%（${r.语义标签.疲劳等级}）· ${r.语义标签.神经特质} · 可承受 ${ev.cap.hours}h`;
  const detailBody = issuesHtml
    + `<div class="psec">你的原计划</div>
       <table class="imptable"><thead><tr><th>开始</th><th>任务</th><th>负荷</th><th>时段系数</th></tr></thead><tbody>${origRows}</tbody></table>`
    + (ev.issues.length ? `
       <div class="psec">调整后（总时长 ${rv.totalH.toFixed(1)} 小时）</div>
       <table class="imptable"><thead><tr><th>时段</th><th>任务</th><th>时长</th></tr></thead><tbody>${newRows}</tbody></table>
       <div class="psec">改了什么</div>
       <ul class="pchg">${changesHtml}</ul>` : "")
    + `<div class="pnote2">时段系数 = 该时段对你的状态适配度（1.00 最好），由神经特质与时刻共同决定。</div>`;

  addMsg("bot", planVerdictBadge(ev.verdict, ev.tone)
    + ansHtml(headLine, pts, footPlan, { title: "看原计划、调整后排期与逐条改动", body: detailBody })
    + `<div class="pfoot">
      <button class="pbtn ghost" onclick="acceptPlan(this)">就按调整后的来</button>
      <button class="pbtn ghost" onclick="insistPlan(this)">我坚持原计划</button>
    </div>`);
}

function acceptPlan(btn){
  const box = btn.closest(".bubble");
  if(box) box.querySelector(".pfoot").innerHTML = `<span class="pok">已记录：按调整后的计划执行。</span>`;
  STATE.history.push({ role: "bot", text: "计划已采纳（调整版）" });
}

function insistPlan(btn){
  const box = btn.closest(".bubble");
  if(box) box.querySelector(".pfoot").innerHTML =
    `<span class="pnote2">已记录：你选择坚持原计划。系统不会拦你，但会在下次对话时提醒关注疲劳变化。</span>`;
  STATE.planInsist = true;
  STATE.history.push({ role: "bot", text: "用户坚持原计划" });
}

/* ============================================================================
   计划上下文与增量调整
   ----------------------------------------------------------------------------
   为什么要这一层：用户说"这个计划太长了""数学挪到前面"时，系统必须知道
   "这个"指的是哪一份。没有上下文就只能重新问一遍——那不是助手，是表单。
   规则：调整永远在原计划的新副本上做，原件留着，改坏了能退回去。
   ============================================================================ */

const PLAN_CTX = { plan: null, ev: null, rv: null, at: 0, source: "" };

function planCtxSet(plan, ev, rv, source){
  PLAN_CTX.plan = plan; PLAN_CTX.ev = ev; PLAN_CTX.rv = rv;
  PLAN_CTX.at = Date.now(); PLAN_CTX.source = source || "";
}
function planCtxGet(){ return PLAN_CTX; }
function planCtxClear(){ PLAN_CTX.plan = null; PLAN_CTX.ev = null; PLAN_CTX.rv = null; }

function _planClone(p){
  return {
    raw: p.raw || "",
    startH: p.startH, startM: p.startM || 0,
    endH: p.endH, endM: p.endM || 0,
    durMin: p.durMin,
    items: (p.items || []).map(x => ({ name: x.name, load: x.load, kind: x.kind, raw: x.raw })),
    hasBreak: !!p.hasBreak, hasPlanWord: true,
    end: p.end || 0
  };
}

/* 一句话 → 调整动作。解析不出来就如实说解析不出来，不猜。 */
function planAdjust(utterance, r){
  if (!PLAN_CTX.plan) return { ok: false, reason: "noctx" };

  const t = String(utterance || "");
  const p = _planClone(PLAN_CTX.plan);
  const cap = planCapacity(r);
  const notes = [];

  // ① 删掉某项
  for (const tk of PLAN_TASKS) {
    if (tk.re.test(t) && /(去掉|不要|删掉|删除|砍掉|不学|取消)/.test(t) && p.items.length > 1) {
      const before = p.items.length;
      p.items = p.items.filter(x => x.name !== tk.name);
      if (p.items.length < before) notes.push(`去掉「${tk.name}」`);
      break;
    }
  }

  // ② 指定结束时间（"改到 22 点结束" / "22 点结束吧" 两种语序都认）
  let endAt = t.match(/(?:改到|到|结束在|结束于)\s*(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点)/);
  if (!endAt) endAt = t.match(/(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点)\s*(?:前)?\s*(?:结束|收工|完)/);
  if (endAt && /(结束|收工|完)/.test(t)) {
    const eh = planHour(endAt[1], t);
    const em = endAt[2] ? parseInt(endAt[2], 10) : 0;
    let d = (eh * 60 + em) - (p.startH * 60 + p.startM);
    if (d <= 0) d += 1440;
    if (d !== p.durMin) {
      notes.push(`结束时间 ${fmtHM(p.startH * 60 + p.startM + p.durMin)} → ${fmtHM(eh * 60 + em)}`);
      p.durMin = d;
    }
  }

  // ③ 总时长
  if (!/结束/.test(t)) {
    if (/(缩短|短一点|短一些|少一点|太长|减少|压缩|砍一半|砍掉一半)/.test(t)) {
      const m = t.match(/(\d+(?:\.\d+)?)\s*(?:个)?\s*(小时|分钟|h)/i);
      let target = m ? (/小时|h/i.test(m[2]) ? Math.round(parseFloat(m[1]) * 60) : parseInt(m[1], 10))
                     : Math.round(p.durMin * 0.7);
      // 收成 30 分钟刻度：没人会把计划定在 21:48，那种数字一看就是算出来的
      target = Math.round(target / 30) * 30;
      // 本来就超了承受线的话，缩到这个整数点最自然（4h → 3h）
      if (Math.abs(target - cap.hours * 60) <= 20) target = cap.hours * 60;
      target = Math.max(30, Math.min(target, p.durMin));
      if (target !== p.durMin) {
        const oldEnd = fmtHM(p.startH * 60 + p.startM + p.durMin);
        const newEnd = fmtHM(p.startH * 60 + p.startM + target);
        notes.push(`总时长 ${(p.durMin / 60).toFixed(1)}h → ${(target / 60).toFixed(1)}h`);
        if (oldEnd !== newEnd) notes.push(`结束时间 ${oldEnd} → ${newEnd}`);
        p.durMin = target;
      }
    } else if (/(延长|加长|多一点|再长|不够|加半小时|加一小时)/.test(t)) {
      const limit = cap.hours * 60;
      const target = Math.min(limit, Math.round(p.durMin * 1.25));
      if (target > p.durMin) {
        notes.push(`总时长 ${(p.durMin / 60).toFixed(1)}h → ${(target / 60).toFixed(1)}h（上限 ${cap.hours}h）`);
        p.durMin = target;
      } else if (p.durMin >= limit) {
        notes.push(`已到可承受上限 ${cap.hours}h，不再延长`);
      }
    }
  }

  // ④ 起止平移
  const sm = String(p.startM).padStart(2, "0");
  if (/(提前|早一点|早点|往前)/.test(t)) {
    const old = String(p.startH).padStart(2, "0") + ":" + sm;
    p.startH = (p.startH + 23) % 24;
    notes.push(`开始 ${old} → ${fmtHM(p.startH * 60 + p.startM)}`);
  } else if (/(推后|晚一点|晚点|往后|延后)/.test(t)) {
    const old = String(p.startH).padStart(2, "0") + ":" + sm;
    p.startH = (p.startH + 1) % 24;
    notes.push(`开始 ${old} → ${fmtHM(p.startH * 60 + p.startM)}`);
  }
  const startAt = t.match(/(?:从|改到|改成)\s*(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点)/);
  if (startAt && !endAt) {
    p.startH = planHour(startAt[1], t);
    p.startM = startAt[2] ? parseInt(startAt[2], 10) : 0;
    notes.push(`改为 ${fmtHM(p.startH * 60 + p.startM)} 开始`);
  }

  // ⑤ 顺序：把某任务提到最前
  if (/(先|提前做|放前面|排前|开头)/.test(t)) {
    for (const tk of PLAN_TASKS) {
      if (tk.re.test(t)) {
        const idx = p.items.findIndex(x => x.name === tk.name);
        if (idx > 0) {
          const it = p.items.splice(idx, 1)[0];
          p.items.unshift(it);
          notes.push(`「${tk.name}」提到最前`);
        }
        break;
      }
    }
  }

  // ⑥ 休息
  if (/(加.*休息|休息.*加|要休息|多休息|插.*休息|间隔里)/.test(t) && !p.hasBreak) {
    p.hasBreak = true; notes.push("任务之间插入固定休息");
  }
  if (/(不要休息|不用休息|别休息)/.test(t) && p.hasBreak) {
    p.hasBreak = false; notes.push("去掉休息（不建议，风险已记录）");
  }

  if (!notes.length) return { ok: false, reason: "unparsed" };

  p.end = (p.startH * 60 + p.startM + p.durMin) % 1440;
  const ev = evaluatePlan(p, r);
  const rv = revisePlan(p, r, ev);
  planCtxSet(p, ev, rv, "adjust");
  return { ok: true, plan: p, ev, rv, notes };
}

/* ---------- 渲染：重点排期表（细节时才展开） ---------- */
function planRowsHtml(rows, baseMin){
  return `<table class="imptable"><thead><tr><th>时段</th><th>内容</th><th>时长</th></tr></thead><tbody>`
    + rows.map(x => `<tr${x.rest ? ' class="prest"' : ""}>`
        + `<td>${fmtHM(baseMin + x.start)}–${fmtHM(baseMin + x.start + x.dur)}</td>`
        + `<td>${x.rest ? "休息" : x.name}</td><td>${x.dur} 分钟</td></tr>`).join("")
    + `</tbody></table>`;
}

/* ---------- 把一个计划说成「结论 + 三条 + 可展开」 ---------- */
function planAnswerHtml(p, ev, rv, r, notes){
  const t = r.语义标签 || {};
  const cap = planCapacity(r);
  const sMin = p.startH * 60 + p.startM;
  const start = fmtHM(sMin);
  const end = fmtHM((sMin + p.durMin) % 1440);
  const vTxt = ev.verdict === "适合执行" ? "可以照这个执行"
             : ev.verdict === "需要调整" ? "调过之后能执行"
             : "现在不适合执行";

  let head;
  if (t.疲劳等级 === "高") {
    head = `<em>先别按计划学</em>　疲劳 ${r.厂商指标.疲劳度}% 已在熔断区，下面这份只是恢复后的参考`;
  } else {
    head = `${start}–${end}（${(p.durMin / 60).toFixed(1)} 小时）· ${vTxt}`;
  }

  const pts = [];
  if (notes && notes.length) {
    notes.slice(0, 3).forEach(n => pts.push(n));
    if (notes.length > 3) pts.push(`另外还有 ${notes.length - 3} 处微调，见下方完整排期`);
  }
  // 改动只有一条时补上当前仍然存在的风险项，别让回答只有一个短句
  if (pts.length < 3) {
    const joined = pts.join(" ");
    for (const is of ev.issues) {
      if (pts.length >= 3) break;
      if (joined.indexOf(is.tag) >= 0) continue;
      // 调整后的排期本身已经插入休息段，就不要再报「缺少休息」——
      // 那会让用户看到一张有休息的表，却被结论说没休息。
      if (notes && notes.length && is.id === "R2" && rv.brkCount > 0) continue;
      pts.push(`<b>仍要注意 · ${is.tag}</b>　${is.detail}`);
    }
  }
  if (!pts.length) {
    pts.push("<b>R1 时长</b>　在可承受范围内");
    pts.push("<b>R2 休息</b>　有间隔安排");
    pts.push("<b>R3/R4</b>　高负荷落在状态好的时段，类型对得上你的特质");
  }

  const foot = `依据：疲劳 ${r.厂商指标.疲劳度}%（${t.疲劳等级}）· ${t.神经特质} · 单段上限 ${cap.brk} 分钟`;

  const more = {
    title: "看完整排期与改动明细",
    body: planRowsHtml(rv.rows, sMin)
      + (rv.changes.length
          ? `<ul class="pchg">${rv.changes.map(c => `<li>${c}</li>`).join("")}</ul>`
          : `<p class="pnote2">相对你的原计划没有结构性改动。</p>`)
      + (ev.passes.length
          ? `<p class="pnote2">通过项：${ev.passes.map(x => x.id + " " + x.tag).join(" · ")}</p>` : "")
  };

  return { head, pts, foot, more };
}

/* ---------- 采集表单（缺时段或任务时用，而不是空口追问） ---------- */
function planIntakeForm(startHint, taskHint){
  return `<div class="pcbox">
    <div class="pcrow">
      <label>开始</label><input id="piStart" value="${startHint || "19:00"}">
      <label>结束</label><input id="piEnd" value="21:30">
    </div>
    <div class="pcrow wide">
      <label>任务（按顺序，逗号分隔）</label>
      <input id="piTasks" value="${taskHint || ""}" placeholder="例如：数学，英语阅读">
    </div>
    <div class="pcbtns">
      <button class="pbtn" onclick="planIntakeSubmit(this)">按当前状态排一版</button>
    </div>
  </div>`;
}

function planIntakeSubmit(btn){
  const box = btn.closest(".bubble") || document;
  const val = id => (box.querySelector("#" + id) || {}).value || "";

  const toMin = s => {
    const m = String(s).match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  };
  let a = toMin(val("piStart")), b = toMin(val("piEnd"));
  if (a === null) a = 19 * 60;
  if (b === null) b = a + 150;
  if (b <= a) b += 1440;

  const names = String(val("piTasks")).split(/[，,、;；]/).map(s => s.trim()).filter(Boolean);
  if (!names.length) {
    btn.parentNode.insertAdjacentHTML("beforebegin",
      `<div class="pnote2" style="color:var(--red)">任务至少要填一项。</div>`);
    return;
  }
  const items = names.map(name => {
    let hit = null;
    for (const tk of PLAN_TASKS) { if (tk.re.test(name)) { hit = tk; break; } }
    return hit ? { name: hit.name, load: hit.load, kind: hit.kind, raw: name }
               : { name: name.slice(0, 10), load: 2, kind: "一般任务", raw: name };
  });

  const plan = {
    raw: names.join("，"),
    startH: Math.floor(a / 60), startM: a % 60,
    endH: Math.floor(b / 60), endM: b % 60,
    durMin: b - a, items, hasBreak: /(休息|歇)/.test(names.join("")),
    hasPlanWord: true, end: b % 1440
  };

  const r = activeRecord();
  if (!r) { btn.disabled = true; return; }
  const ev = evaluatePlan(plan, r);
  const rv = revisePlan(plan, r, ev);
  planCtxSet(plan, ev, rv, "intake");

  const a2 = planAnswerHtml(plan, ev, rv, r, null);
  btn.disabled = true;
  btn.textContent = "已排好";
  addMsg("bot", verdictBadge("计划建议") + ansHtml(a2.head, a2.pts, a2.foot, a2.more)
    + `<div class="pfoot"><button class="pbtn ghost" onclick="acceptPlan(this)">就按这个来</button>
       <button class="pbtn ghost" onclick="insistPlan(this)">我自己再想想</button></div>`);
}

/* ---------- 计划通道：所有"谈计划"的话都从这里出 ---------- */
function planChannel(text, r, s){
  const t = String(text || "");
  const ctx = PLAN_CTX;

  /* ① 已有计划 + 调整指令 → 在原计划上改 */
  if (ctx.plan && s && s.adjust) {
    const res = planAdjust(t, r);
    if (res.ok) {
      const a = planAnswerHtml(res.plan, res.ev, res.rv, r, res.notes);
      return {
        text: ansHtml(`已按你说的调整：${a.head}`, a.pts, a.foot, a.more),
        verdict: "计划建议",
        steps: [
          { name: "计划召回", detail: `复用 ${fmtHM(ctx.plan.startH * 60 + ctx.plan.startM)} 那份（${(ctx.plan.durMin / 60).toFixed(1)}h）`, on: true },
          { name: "调整解析", detail: res.notes.join("；"), on: true },
          { name: "规则复核", detail: `R1–R4 重算 → ${res.ev.verdict}`, on: true }
        ],
        _rule: "plan.adjust"
      };
    }
    return {
      text: ansHtml("听出你在调计划，但没听出往哪个方向调。", [
        "<b>缩短</b>　太长了 / 缩到 2 小时 / 22 点结束",
        "<b>换顺序</b>　先做数学 / 英语挪到后面",
        "<b>改时间</b>　提前半小时 / 从 20 点开始",
        "<b>增删</b>　加个 10 分钟休息 / 去掉英语"
      ], `当前这份：${fmtHM(ctx.plan.startH * 60 + ctx.plan.startM)} 开始，共 ${(ctx.plan.durMin / 60).toFixed(1)} 小时。`),
      verdict: "计划建议",
      steps: [
        { name: "计划召回", detail: "命中上下文", on: true },
        { name: "调整未解析", detail: "不猜，给出可说的话术", on: true }
      ],
      _rule: "plan.ask"
    };
  }

  /* ② 已有计划 + 问"合理吗" → 重新评审同一份 */
  if (ctx.plan && /(合理|行不行|怎么样|好不好|对吗|有问题|靠谱|能行)/.test(t)) {
    const ev = evaluatePlan(ctx.plan, r);
    const rv = revisePlan(ctx.plan, r, ev);
    planCtxSet(ctx.plan, ev, rv, "review");
    const a = planAnswerHtml(ctx.plan, ev, rv, r, null);
    return {
      text: ansHtml(`重新评了一遍：${a.head}`, a.pts, a.foot, a.more),
      verdict: "计划建议",
      steps: [
        { name: "计划召回", detail: "复用上下文中的计划", on: true },
        { name: "规则复核", detail: `R1–R4 → ${ev.verdict}`, on: true },
        { name: "状态对齐", detail: `疲劳 ${r.厂商指标.疲劳度}% · ${r.语义标签.神经特质}`, on: true }
      ],
      _rule: "plan.review"
    };
  }

  /* ③ 没有上下文：有任务就当场排一版，没任务就给采集表单 */
  if (/^(帮我|给我|我想|我要|能不能|可以)/.test(t) || /(排|安排|计划|规划)/.test(t)) {
    const tk = PLAN_TASKS.find(x => x.re.test(t));
    const trait = r.语义标签.神经特质 || "均衡型";
    const cap = planCapacity(r);

    if (tk) {
      const startH = _planInferStart(t, trait);
      const durMin = Math.min(cap.hours * 60, 120);
      const plan = {
        raw: t, startH, startM: 0,
        endH: ((startH * 60 + durMin) / 60) | 0, endM: (startH * 60 + durMin) % 60,
        durMin,
        items: [{ name: tk.name, load: tk.load, kind: tk.kind, raw: tk.name }],
        hasBreak: true, hasPlanWord: true,
        end: (startH * 60 + durMin) % 1440
      };
      const ev = evaluatePlan(plan, r);
      const rv = revisePlan(plan, r, ev);
      planCtxSet(plan, ev, rv, "new");
      const a = planAnswerHtml(plan, ev, rv, r, null);
      return {
        text: ansHtml(`按你的状态排了一版：${a.head}`, a.pts, a.foot, a.more),
        verdict: "计划建议",
        steps: [
          { name: "意图识别", detail: "计划类 · 只给了任务没给时段", on: true },
          { name: "时段推断", detail: `${trait} → 建议 ${String(startH).padStart(2, "0")}:00 起`, on: true },
          { name: "规则生成", detail: `时长按疲劳等级封顶 ${cap.hours}h，R1–R4 已过`, on: true }
        ],
        _rule: "plan.new"
      };
    }

    return {
      text: ansHtml("排计划我需要两样：<em>时段</em> 和 <em>任务</em>。", [
        "<b>时段</b>　19:00–21:30，或「晚上八点到十点」",
        "<b>任务</b>　数学，英语阅读，整理笔记（按你想做的先后写）"
      ], "填好我按你当前的疲劳和神经特质排一版，并逐条说明为什么这么排。") + planIntakeForm(),
      verdict: "计划建议",
      steps: [
        { name: "意图识别", detail: "计划类 · 缺时段与任务", on: true },
        { name: "信息补全", detail: "给表单而不是空口追问", on: true }
      ],
      _rule: "plan.intake"
    };
  }

  return null;
}

/* 没给时段时按特质推一个起点，而不是一律 19:00 */
function _planInferStart(t, trait){
  if (/(晚上|今晚|夜里|夜间)/.test(t)) return trait === "Theta主导型" ? 20 : 19;
  if (/(下午|午后)/.test(t)) return 14;
  if (/(上午|早上|早晨|清晨)/.test(t)) return trait === "Theta主导型" ? 10 : 9;
  if (trait === "Beta主导型") return 8;
  if (trait === "Alpha主导型") return 9;
  if (trait === "Theta主导型") return 10;
  return 9;
}
