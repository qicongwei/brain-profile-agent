/* ============================================================
   状态趋势可视化（Trend Visualization）
   ------------------------------------------------------------
   把"为什么这样判定"画出来：
   - 疲劳度 × 专注潜能 二维象限图
   - 三色区域 = 三种判定结果对应的空间
   - 当前用户落点 + 群体分布散点做对照
   ============================================================ */

/* 判定区域定义（与规则表口径严格一致） */
/* 疲劳度 x 轴 [0,100]，专注潜能 y 轴 [0,100] */
const ZONES = [
  {
    name: "真性疲劳区",
    verdict: "真性疲劳",
    color: "#FCEBEB", stroke: "#F7C1C1", dot: "#A32D2D",
    test: (f, a) => f >= 65
  },
  {
    name: "假性疲劳区",
    verdict: "假性疲劳",
    color: "#E1F5EE", stroke: "#9FE1CB", dot: "#0F6E56",
    test: (f, a) => f < 65 && a >= 75
  },
  {
    name: "中性区",
    verdict: "中性",
    color: "#FAEEDA", stroke: "#FAC775", dot: "#854F0B",
    test: (f, a) => f < 65 && a < 75
  }
];

function zoneOf(f, a){
  return ZONES.find(z => z.test(f, a)) || ZONES[2];
}

/* ---------- F2 判定沙盘 ---------- */
/* 沙盘的结论必须来自同一个 judge()，否则「可解释」是假的。
   临时把连续疲劳次数归零，避免历史状态干扰演示。 */
function sandboxJudge(f, a){
  const rec = {
    档案编号: "沙盘",
    语义标签: {
      神经特质: "—",
      疲劳等级: toLevel("疲劳度", f),
      专注等级: toLevel("专注潜能", a),
      压力等级: "中"
    },
    厂商指标: { 疲劳度: f, 专注潜能: a, 压力指数: 50, 放松指数: 50 }
  };
  const saved = STATE.consecutiveFatigue;
  STATE.consecutiveFatigue = 0;
  const out = judge("疲劳表达", rec, true);
  STATE.consecutiveFatigue = saved;
  return out;
}

/* 翻转点：当前离另一侧边界还差几个点 */
function flipInfo(f, a){
  if(f >= 65){
    return { cls: "stop",
      text: `已越过熔断线 <b>${f - 65}</b> 个点。疲劳降到 <b>64</b> 以下，才会退出「真性疲劳」。` };
  }
  if(a >= 75){
    return { cls: "",
      text: `疲劳再涨 <b>${65 - f}</b> 个点（到 65）就翻成「真性疲劳」；专注跌到 <b>74</b> 会退出督促区，变成「中性」。` };
  }
  return { cls: "",
    text: `专注再涨 <b>${75 - a}</b> 个点（到 75）就进入可督促区；疲劳离熔断线还有 <b>${65 - f}</b> 个点。` };
}

function updateSandbox(){
  const sf = $("sbF"), sa = $("sbA");
  if(!sf || !sa) return;
  const f = +sf.value, a = +sa.value;
  if($("sbFVal")) $("sbFVal").textContent = f + "%";
  if($("sbAVal")) $("sbAVal").textContent = a + "%";

  const out = sandboxJudge(f, a);
  const z = zoneOf(f, a);
  const label = {
    "真性疲劳": "真性疲劳", "假性疲劳": "假性疲劳", "中性": "中性",
    "假性疲劳_熔断": "熔断", "假性疲劳_用户关闭": "仅告知"
  }[out.verdict] || out.verdict;

  if($("sbVerdict")) $("sbVerdict").innerHTML = verdictBadge(label);

  const fi = flipInfo(f, a);
  if($("sbFlip")){
    $("sbFlip").className = "sbflip" + (fi.cls ? " " + fi.cls : "");
    $("sbFlip").innerHTML = fi.text;
  }

  const ruleLine = f >= 65
    ? "规则 R1 · 疲劳等级=高 → 真性疲劳（硬熔断，不可绕过）"
    : (a >= 75
        ? "规则 R2 · 疲劳非高 且 专注=高 → 假性疲劳（可督促）"
        : "规则 R3 · 未同时满足 R1 / R2 → 中性（不干预）");
  if($("sbPath")){
    $("sbPath").innerHTML =
      `疲劳 ${f}%（${toLevel("疲劳度", f)}）　·　专注 ${a}%（${toLevel("专注潜能", a)}）<br>${ruleLine}`;
  }

  // 联动象限图上的当前点
  const c = window.__tvCoord;
  if(c){
    const cx = c.x(f), cy = c.y(a);
    ["tvDotHalo", "tvDot"].forEach(id => {
      const el = document.getElementById(id);
      if(el){ el.setAttribute("cx", cx); el.setAttribute("cy", cy); el.setAttribute("fill", z.dot); }
    });
  }
}

/* ---------- F2 一话两答：同一句话，两份档案 ---------- */
function verdictOfRecord(r){
  const t = r.语义标签 || {};
  if(t.疲劳等级 === "高") return "真性疲劳";
  if(t.专注等级 === "高") return "假性疲劳";
  return "中性";
}

function renderPairDemo(){
  const box = $("pairBox");
  if(!box) return;
  const pool = (typeof allRecords === "function") ? allRecords() : RECORDS;
  const cand = pool.filter(r => r && r.厂商指标 && r.语义标签);
  if(cand.length < 2){
    box.innerHTML = `<div class="sigerr">至少需要两份档案才能做对照。</div>`;
    return;
  }

  let A = cand.find(r => verdictOfRecord(r) === "假性疲劳");
  let B = cand.find(r => verdictOfRecord(r) === "中性")
       || cand.find(r => verdictOfRecord(r) === "真性疲劳");
  if(!A || !B || A === B){
    A = cand[0];
    B = cand[cand.length - 1];
  }

  const card = r => {
    const v = verdictOfRecord(r);
    const m = r.厂商指标;
    const tone = v === "真性疲劳" ? "bad" : v === "假性疲劳" ? "good" : "flat";
    return `<div class="paircard ${tone}">
      <div class="pairname">${r.姓名 || r.档案编号}　<span>${r.档案编号}</span></div>
      <div class="pairverdict">${v}</div>
      <div class="pairnum">疲劳 ${m.疲劳度}%　专注 ${m.专注潜能}%</div>
      <div class="pairnum">脑力指数 ${(r.原生指标 && r.原生指标.脑力指数) || "—"}</div>
    </div>`;
  };

  box.innerHTML = `
    <div class="pairquery">同一句话：「我学不动了」</div>
    <div class="pairgrid">${card(A)}${card(B)}</div>
    <div class="segnote">两条结论的差别不来自话术，来自一个数：专注潜能 ${A.厂商指标.专注潜能}% 与 ${B.厂商指标.专注潜能}%，中间那条线是 <b>75</b>。</div>`;
}

/* ---------- F3 段级轨迹：同一次采集内的状态漂移 ---------- */
function renderSegTrack(r){
  const segs = r.段级序列 || [];
  if(segs.length < 3) return "";

  const vals = segs.map(s => (s.Delta || 0) + (s.Theta || 0));
  const n = vals.length;
  const sorted = [...vals].sort((a, b) => a - b);
  const med = sorted[Math.floor(n / 2)];
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / n);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const outCnt = vals.filter(v => v > mean + sd).length;

  const W = 640, H = 150, P = { l: 38, r: 14, t: 12, b: 24 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const ymin = Math.max(0, Math.floor(lo - 6));
  const ymax = Math.min(100, Math.ceil(hi + 6));
  const span = (ymax - ymin) || 1;
  const x = i => P.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = v => P.t + ih - ((v - ymin) / span) * ih;

  const bandTop = y(Math.min(ymax, mean + sd));
  const bandBot = y(Math.max(ymin, mean - sd));
  const band = `<rect x="${P.l}" y="${bandTop.toFixed(1)}" width="${iw}" height="${Math.max(0, bandBot - bandTop).toFixed(1)}" fill="#EEEDFE"/>`;
  const medLine = `<line x1="${P.l}" y1="${y(med).toFixed(1)}" x2="${P.l + iw}" y2="${y(med).toFixed(1)}" stroke="#7F77DD" stroke-width="1" stroke-dasharray="5 3"/>`;
  const poly = `<polyline points="${vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="#534AB7" stroke-width="1.6"/>`;
  const dots = vals.map((v, i) => {
    const over = v > mean + sd;
    return `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${over ? 3.2 : 2.1}" fill="${over ? "#E24B4A" : "#534AB7"}"/>`;
  }).join("");

  const yTicks = [ymin, Math.round((ymin + ymax) / 2), ymax].map(v =>
    `<line x1="${P.l}" y1="${y(v).toFixed(1)}" x2="${P.l + iw}" y2="${y(v).toFixed(1)}" stroke="#EDEBE4" stroke-width="0.5"/>
     <text x="${P.l - 6}" y="${(y(v) + 3).toFixed(1)}" font-size="9.5" fill="#8A8880" text-anchor="end">${v}</text>`).join("");
  const xTicks = [0, Math.floor(n / 2), n - 1].map(i =>
    `<text x="${x(i).toFixed(1)}" y="${H - 8}" font-size="9.5" fill="#8A8880" text-anchor="middle">第${i + 1}段</text>`).join("");

  const dur = (r.原始数据指针 && r.原始数据指针.时长) || "—";

  return `<div class="card" style="margin-top:12px">
    <h3><span class="layer">轨迹</span> 同一次采集内的状态漂移</h3>
    <p class="pnote">这次采集共 ${dur}，切成 ${n} 段（每段约 9 秒）。纵轴是慢波占比（Delta+Theta）——它就是判定疲劳时用的驱动量。</p>
    <svg viewBox="0 0 ${W} ${H}" class="segsvg" preserveAspectRatio="none">
      ${band}${yTicks}${medLine}${poly}${dots}${xTicks}
    </svg>
    <div class="segleg">
      <span><i style="background:#534AB7"></i>每段慢波占比</span>
      <span><i style="background:#7F77DD"></i>基线（中位 ${med.toFixed(1)}%）</span>
      <span><i style="background:#EEEDFE"></i>±1σ 区间</span>
      <span><i style="background:#E24B4A"></i>越界段</span>
    </div>
    <div class="segstat">
      <span>波动范围 <b>${lo.toFixed(1)}% – ${hi.toFixed(1)}%</b></span>
      <span>标准差 <b>${sd.toFixed(2)}</b></span>
      <span>越界 <b>${outCnt} / ${n} 段</b></span>
    </div>
    <div class="segnote">只有 ${dur}，慢波就在 <b>${lo.toFixed(0)}%–${hi.toFixed(0)}%</b> 之间摆动，${outCnt} 段越过基线一个标准差。<b>这说明单次瞬时测量不足以代表一个人</b>——所以系统不拿一纸报告定终身，而是把每次采集当基线，靠后续自评持续校准。</div>
  </div>`;
}

/* ---------- 绘制象限图 ---------- */
function renderTrendView(){
  const box = $("trendBody");
  if(!box) return;

  const rNow = (typeof activeRecord === "function") ? activeRecord() : currentSubj;
  if(!rNow){
    box.innerHTML = (typeof noDataCard === "function")
      ? noDataCard("「状态趋势」")
      : '<div class="card"><p class="pnote">还没有你的数据。</p></div>';
    return;
  }

  const W = 460, H = 320;
  const pad = { l: 46, r: 16, t: 16, b: 40 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;

  const x = f => pad.l + (f / 100) * iw;
  const y = a => pad.t + ih - (a / 100) * ih;

  const r = rNow;
  const cf = r.厂商指标.疲劳度;
  const ca = r.厂商指标.专注潜能;
  const cur = zoneOf(cf, ca);

  // 区域色块
  const bg = ZONES.map(z => {
    if(z.name === "真性疲劳区"){
      return `<rect x="${x(65)}" y="${pad.t}" width="${x(100)-x(65)}" height="${ih}" fill="${z.color}"/>`;
    }
    if(z.name === "假性疲劳区"){
      return `<rect x="${pad.l}" y="${y(100)}" width="${x(65)-pad.l}" height="${y(75)-y(100)}" fill="${z.color}"/>`;
    }
    return `<rect x="${pad.l}" y="${y(75)}" width="${x(65)-pad.l}" height="${y(0)-y(75)}" fill="${z.color}"/>`;
  }).join("");

  // 阈值参考线
  const lines = `
    <line x1="${x(65)}" y1="${pad.t}" x2="${x(65)}" y2="${pad.t+ih}" stroke="#D8D4CB" stroke-dasharray="4 3" stroke-width="1"/>
    <line x1="${pad.l}" y1="${y(75)}" x2="${pad.l+iw}" y2="${y(75)}" stroke="#D8D4CB" stroke-dasharray="4 3" stroke-width="1"/>`;

  // 群体散点（抽样，避免太密）
  const dots = ((typeof allRecords === "function") ? allRecords() : RECORDS).filter((_, i) => i % 3 === 0).map(p => {
    const f = p.厂商指标.疲劳度, a = p.厂商指标.专注潜能;
    return `<circle cx="${x(f)}" cy="${y(a)}" r="2.6" fill="#534AB7" opacity="0.13"/>`;
  }).join("");

  // 当前点
  const curDot = `
    <circle id="tvDotHalo" cx="${x(cf)}" cy="${y(ca)}" r="9" fill="${cur.dot}" opacity="0.18"/>
    <circle id="tvDot" cx="${x(cf)}" cy="${y(ca)}" r="5" fill="${cur.dot}" stroke="#fff" stroke-width="2"/>`;

  // 区域标签
  const labels = `
    <text x="${x(82)}" y="${pad.t+18}" font-size="10.5" fill="#A32D2D" text-anchor="middle" font-weight="500">真性疲劳区</text>
    <text x="${x(32)}" y="${y(88)}" font-size="10.5" fill="#0F6E56" text-anchor="middle" font-weight="500">假性疲劳区</text>
    <text x="${x(32)}" y="${y(30)}" font-size="10.5" fill="#854F0B" text-anchor="middle" font-weight="500">中性区</text>`;

  // 坐标轴
  const axes = `
    <line x1="${pad.l}" y1="${pad.t+ih}" x2="${pad.l+iw}" y2="${pad.t+ih}" stroke="#8A8880" stroke-width="1"/>
    <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t+ih}" stroke="#8A8880" stroke-width="1"/>
    ${[0,25,50,75,100].map(v => `
      <text x="${x(v)}" y="${pad.t+ih+15}" font-size="9.5" fill="#8A8880" text-anchor="middle">${v}</text>`).join("")}
    ${[0,25,50,75,100].map(v => `
      <text x="${pad.l-7}" y="${y(v)+3}" font-size="9.5" fill="#8A8880" text-anchor="end">${v}</text>`).join("")}
    <text x="${pad.l+iw/2}" y="${H-6}" font-size="10.5" fill="#5F5E5A" text-anchor="middle">疲劳度 →（越高越疲劳）</text>
    <text x="12" y="${pad.t+ih/2}" font-size="10.5" fill="#5F5E5A" text-anchor="middle" transform="rotate(-90 12 ${pad.t+ih/2})">专注潜能 →</text>`;

  const svg = `<svg viewBox="0 0 ${W} ${H}" class="trendsvg">
    ${bg}${lines}${dots}${axes}${labels}${curDot}
  </svg>`;

  // 当前状态说明
  const desc = {
    "真性疲劳": "落在<b>真性疲劳区</b>：疲劳已达高位。此时无论专注度多高，都禁止督促——这是硬熔断，不可绕过。",
    "假性疲劳": "落在<b>假性疲劳区</b>：疲劳未达高位，而专注仍然很高。说明抗拒来自任务枯燥，而非能量耗尽——可以督促继续。",
    "中性": "落在<b>中性区</b>：指标未触发明确的干预条件，输出中性提示。"
  }[cur.name] || "";

  const fZone = zoneOf(cf, ca);
  box.innerHTML = `
    <div class="card" style="margin-bottom:12px">
      <h3><span class="layer">沙盘</span> 判定边界 · 拖一下看结论怎么翻转</h3>
      <p class="pnote">判定只依赖两个数：疲劳度的 <b>65</b> 和专注潜能的 <b>75</b>。拖动滑块，左边的点会跟着走进出区域——结论不是猜的，是这两条线算出来的。</p>
      <div class="sbmain">
        <div class="sbchart">
          ${svg}
          <div class="sbfigcap">${desc}</div>
        </div>
        <div class="sbpanel">
          <div class="sbrow">
            <div class="sbrowtop"><span class="sbname">疲劳度</span><span class="sbval" id="sbFVal">${cf}%</span></div>
            <input type="range" class="sbslider" id="sbF" min="0" max="100" step="1" value="${cf}">
            <div class="sbhint">≥65 判为「高」→ 直接触发强制休息</div>
          </div>
          <div class="sbrow">
            <div class="sbrowtop"><span class="sbname">专注潜能</span><span class="sbval" id="sbAVal">${ca}%</span></div>
            <input type="range" class="sbslider" id="sbA" min="0" max="100" step="1" value="${ca}">
            <div class="sbhint">≥75 判为「高」→ 假性疲劳的必要条件</div>
          </div>
          <div class="sbout">
            <div class="sbverdict" id="sbVerdict"></div>
            <div class="sbflip" id="sbFlip"></div>
            <div class="sbpath" id="sbPath"></div>
          </div>
        </div>
      </div>
      <div class="sbfoot">
        <div class="tvlegend">
          ${ZONES.map(z => `<div class="lgi"><i style="background:${z.color};border-color:${z.stroke}"></i>${z.name} → ${z.verdict}</div>`).join("")}
          <div class="lgi"><i style="background:#534AB7;opacity:.35;border:none;border-radius:50%"></i>群体档案分布（抽样 ${Math.ceil(((typeof allRecords === "function") ? allRecords().length : RECORDS.length)/3)} 份）</div>
        </div>
        <div class="tvswitch">
          <span>对照档案</span>
          <select id="trendSel"></select>
        </div>
      </div>
      <div class="sbpair">
        <button class="pbtn ghost" onclick="renderPairDemo()">一话两答 · 同一句话问两个人</button>
        <span class="sbn">对比两份真实档案对同一句「我学不动了」的结论</span>
      </div>
      <div id="pairBox"></div>
    </div>

    ${renderSegTrack(r)}

    <div id="labWrap"></div>

    <div class="card" style="margin-top:12px">
      <h3><span class="layer">解读</span> 阈值口径说明</h3>
      <table class="imptable">
        <thead><tr><th>维度</th><th>判定口径</th><th>依据</th></tr></thead>
        <tbody>
          <tr><td>疲劳度</td><td>≥65% 为「高」；&lt;40% 为「低」</td><td>右偏分布下取上四分位附近为高危线</td></tr>
          <tr><td>专注潜能</td><td>≥75% 为「高」；&lt;50% 为「低」</td><td>专注与疲劳联合定位，单独看不作判据</td></tr>
          <tr><td>压力指数</td><td>≥65% 为「高」；&lt;40% 为「低」</td><td>参与画像展示，不直接触发干预</td></tr>
        </tbody>
      </table>
      <p class="pnote" style="margin-top:9px">图中虚线即上述阈值。三个区域互不重叠、完整覆盖取值空间——任意输入都必然落入且仅落入一个区域，这保证了判定的确定性。</p>
    </div>
  `;

  // 切换对照档案
  const sel = $("trendSel");
  if(sel){
    const pool = (typeof allRecords === "function") ? allRecords() : RECORDS;
    sel.innerHTML = pool.map((p, i) =>
      `<option value="${i}">${p.档案编号} · 疲劳${p.厂商指标.疲劳度}% / 专注${p.厂商指标.专注潜能}%</option>`).join("");
    sel.value = String(Math.max(0, pool.indexOf(r)));
    sel.onchange = () => {
      const v = +sel.value;
      currentSubj = (v < 0) ? null : (pool[v] || null);
      if(typeof tempRecord !== "undefined" && tempRecord){
        tempRecord = null;
        if($("tempTag")) $("tempTag").classList.remove("show");
      }
      renderPanel();
      renderTrendView();
    };
  }

  // 沙盘：坐标函数暴露给 updateSandbox 做点联动
  window.__tvCoord = { x, y };
  const _sf = $("sbF"), _sa = $("sbA");
  if(_sf && _sa){
    _sf.oninput = updateSandbox;
    _sa.oninput = updateSandbox;
    updateSandbox();
  }

  if(typeof renderRuleLab === "function") renderRuleLab();
}
