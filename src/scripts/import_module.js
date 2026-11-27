/* ============================================================
   数据导入模块（Data Import）
   ------------------------------------------------------------
   评委可粘贴自己的脑电数据，系统现场完成：
   原始值 → 语义标签映射 → 判定执行 → 结果展示
   这是"可落地性"最直观的证明：数据换一批，系统照样跑。
   ============================================================ */

/* 参考区间与阈值（与 System Prompt 中的口径一致） */
const THRESHOLDS = {
  疲劳度:   { lowMax: 40, highMin: 65, label: "疲劳度",   unit: "%", invert: false },
  专注潜能: { lowMax: 75, highMin: 75, label: "专注潜能", unit: "%", invert: true  },
  压力指数: { lowMax: 35, highMin: 35, label: "压力指数", unit: "%", invert: false }
};

/* ---------- 数值 → 语义等级（L1 层核心映射） ---------- */
function toLevel(field, value){
  const th = THRESHOLDS[field];
  if(!th) return "中";
  const v = Number(value);
  if(isNaN(v)) return null;

  if(field === "专注潜能"){
    // 越高越好：>=75 高，<50 低，其余中
    if(v >= 75) return "高";
    if(v < 50)  return "低";
    return "中";
  }
  // 疲劳度 / 压力指数：越高越差
  if(v >= 65) return "高";
  if(v < 40)  return "低";
  return "中";
}

/* ---------- 神经特质推断（按频段能量主导） ---------- */
function inferTrait(m){
  const a = Number(m.Alpha能量 ?? m.Alpha ?? 0);
  const b = Number(m.Beta能量  ?? m.Beta  ?? 0);
  const t = Number(m.Theta能量 ?? m.Theta ?? 0);
  if(!a && !b && !t) return "均衡型";
  const max = Math.max(a, b, t);
  if(max === b && b > 0) return "Beta主导型";
  if(max === a && a > 0) return "Alpha主导型";
  if(max === t && t > 0) return "Theta主导型";
  return "均衡型";
}

/* ---------- 解析：支持 JSON / CSV / 键值对三种粘贴格式 ---------- */
function parseEEGInput(raw){
  const text = (raw || "").trim();
  if(!text) return { ok: false, error: "输入为空" };

  // ① JSON
  if(text.startsWith("{") || text.startsWith("[")){
    try {
      let obj = JSON.parse(text);
      if(Array.isArray(obj)) obj = obj[0];
      // 兼容嵌套结构
      const m = obj.厂商指标 || obj.metrics || obj;
      return { ok: true, format: "JSON", metrics: m, raw: obj };
    } catch(e){
      return { ok: false, error: "JSON 解析失败：" + e.message };
    }
  }

  // ② CSV / TSV（两行表头+数值，或单行数值）
  if(/[,\t]/.test(text)){
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if(lines.length >= 2){
      const heads = lines[0].split(/[,\t]/).map(s => s.trim());
      const vals  = lines[1].split(/[,\t]/).map(s => s.trim());
      const m = {};
      heads.forEach((h, i) => { if(vals[i] !== undefined) m[h] = vals[i]; });
      return { ok: true, format: "CSV/TSV", metrics: m };
    }
  }

  // ③ 键值对（每行 `键: 值` 或 `键=值`）
  const m = {};
  text.split(/\r?\n/).forEach(line => {
    const mt = line.match(/^\s*([^:=：]+)\s*[:=：]\s*(.+?)\s*$/);
    if(mt) m[mt[1].trim()] = mt[2].trim();
  });
  if(Object.keys(m).length) return { ok: true, format: "键值对", metrics: m };

  return { ok: false, error: "无法识别格式。支持 JSON、CSV（表头行+数值行）、或每行「字段: 数值」" };
}

/* ---------- 字段名归一化（兼容各种写法） ---------- */
const FIELD_ALIASES = {
  疲劳度:   ["疲劳度","疲劳","fatigue","Fatigue","FATIGUE","疲劳指数","fatigueIndex"],
  专注潜能: ["专注潜能","专注","专注度","attention","Attention","专注力","focus"],
  压力指数: ["压力指数","压力","stress","Stress","压力值"],
  放松指数: ["放松指数","放松","relax","Relax","放松度"],
  Alpha能量:["Alpha能量","Alpha","alpha","α能量","alpha能量"],
  Beta能量: ["Beta能量","Beta","beta","β能量","beta能量"],
  Theta能量:["Theta能量","Theta","theta","θ能量","theta能量"],
  Delta能量:["Delta能量","Delta","delta","δ能量","delta能量"]
};

function normalizeMetrics(raw){
  const out = {};
  const missing = [];
  for(const [std, aliases] of Object.entries(FIELD_ALIASES)){
    let found = null;
    for(const a of aliases){
      // 精确匹配 + 忽略大小写的模糊匹配
      if(raw[a] !== undefined){ found = raw[a]; break; }
      const k = Object.keys(raw).find(x => x.toLowerCase() === a.toLowerCase());
      if(k){ found = raw[k]; break; }
    }
    if(found !== null && found !== "") out[std] = found;
    else missing.push(std);
  }
  // 至少要能算语义标签
  const need = ["疲劳度","专注潜能","压力指数"];
  const lack = need.filter(f => out[f] === undefined);
  return { metrics: out, missing, lack };
}

/* ---------- 由派生轨反推原生轨（保证两轨自洽，与 cohort 生成口径一致） ---------- */
const LEVEL2VENDOR = { "低": "优秀", "中": "良好", "高": "一般" };
const REGION_W = { "左前": 0.90, "左中": 1.03, "左后": 1.22, "右前": 1.11, "右中": 0.64, "右后": 1.00 };

function nativeFromDerived(levels, focus, bands){
  const a = Number(bands.Alpha) || 0, b = Number(bands.Beta) || 0,
        t = Number(bands.Theta) || 0, d = Number(bands.Delta) || 0;
  const base = (a + b + t + d) / 4 * 0.6;
  const regions = {};
  Object.entries(REGION_W).forEach(([k, w]) => {
    regions[k] = base > 0 ? Math.round(base * w * 100) / 100 : 0;
  });
  const vals = Object.values(regions);
  const mx = Math.max(...vals, 0), mn = Math.min(...vals, Infinity);
  const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
  const balance = (mean > 0 && isFinite(mn))
    ? Math.round((mx - mn) / mean * 1000) / 100 : 0;
  const entries = Object.entries(regions);
  const hi = entries.length ? entries.reduce((p, c) => c[1] > p[1] ? c : p)[0] : "—";
  const lo = entries.length ? entries.reduce((p, c) => c[1] < p[1] ? c : p)[0] : "—";

  return {
    脑疲劳度: LEVEL2VENDOR[levels.疲劳等级] || "良好",
    情绪状态: LEVEL2VENDOR[levels.压力等级] || "良好",
    脑力指数: Math.round((Number(focus) || 0) * 100) / 100,
    脑区均衡度: balance,
    脑区分值: regions,
    优势脑区: hi, 弱势脑区: lo,
    思维类型: {},          // 导入数据不含报告维度时不臆造
    学习专注力: {},
    _derivedOnly: true     // 标记：由派生轨推定，而非报告原样给出
  };
}

/* ---------- 生成档案（导入 / 上传共用） ---------- */
function makeProvisionalRecord(metrics){
  const lev = {
    疲劳等级: toLevel("疲劳度", metrics.疲劳度),
    专注等级: toLevel("专注潜能", metrics.专注潜能),
    压力等级: toLevel("压力指数", metrics.压力指数)
  };
  // 缺失字段兜底为"中"，并标记
  const degraded = [];
  Object.keys(lev).forEach(k => { if(lev[k] === null){ lev[k] = "中"; degraded.push(k); } });

  const bands = {
    Alpha: Number(metrics.Alpha能量) || 0,
    Beta:  Number(metrics.Beta能量)  || 0,
    Theta: Number(metrics.Theta能量) || 0,
    Delta: Number(metrics.Delta能量) || 0
  };

  return {
    档案编号: "USER-IMPORT",
    采集日期: new Date().toISOString().slice(0,10),
    采集时段: "现场导入",
    性别: "—", 年龄段: "—",
    原始数据指针: { 文件: "（未提供原始 Hex）", 点位: [], 采样率: "—" },
    原生指标: nativeFromDerived(lev, metrics.专注潜能, bands),
    厂商指标: {
      疲劳度:   Number(metrics.疲劳度)   || 0,
      专注潜能: Number(metrics.专注潜能) || 0,
      放松指数: Number(metrics.放松指数) || 0,
      压力指数: Number(metrics.压力指数) || 0,
      Alpha能量: bands.Alpha,
      Beta能量:  bands.Beta,
      Theta能量: bands.Theta,
      Delta能量: bands.Delta
    },
    语义标签: {
      神经特质: inferTrait(metrics),
      ...lev
    },
    _provisional: true,
    _source: "upload",       // 供「档案陈旧」规则短路：现场档案永不陈旧
    _degraded: degraded
  };
}

/* ---------- 数据管理视图（档案池：选择 / 删除 / 添加） ---------- */
const SAMPLE_IMPORT = `{
  "疲劳度": 22,
  "专注潜能": 91,
  "压力指数": 28,
  "Alpha能量": 31.2,
  "Beta能量": 18.4,
  "Theta能量": 12.6,
  "Delta能量": 6.8
}`;

function verdictBadgeClass(v){
  return {
    "真性疲劳": "danger", "假性疲劳": "warn", "熔断": "warn",
    "仅告知": "muted", "信息不足": "muted", "闲聊": "muted",
    "中性": "ok", "状态报告": "ok", "计划建议": "ok"
  }[v] || "ok";
}

let DATA_PATH = "none";   // "none" 无数据走问卷 | "eeg" 有脑电数据

function renderImportView(){
  const box = $("importBody");
  if(!box) return;
  const st = poolStats();

  box.innerHTML = `
    <div class="pathhead">
      <div class="pathtitle">你手上有脑电数据吗？</div>
      <div class="pathtip">两条路选一条就够。也可以叠加：先导入脑电，再补一份问卷把主观维度补齐。</div>
    </div>

    <div class="pathpick">
      <button class="pathcard ${DATA_PATH === "none" ? "active" : ""}" data-p="none">
        <b>没有数据</b>
        <span>做 15 道题的自评，约 3 分钟</span>
      </button>
      <button class="pathcard ${DATA_PATH === "eeg" ? "active" : ""}" data-p="eeg">
        <b>有脑电数据</b>
        <span>导入 CSV / Excel / JSON，一行一条</span>
      </button>
    </div>

    <div class="pathbody ${DATA_PATH === "none" ? "" : "hide"}" id="pathNone">
      <div class="card">
        <h3><span class="layer">路径 1</span> 用问卷建立档案</h3>
        <p class="pnote">没有设备也能用。题目按<b>当前时段、上次结果、档案缺口</b>动态生成，每次不完全一样；答完立刻生成档案并参与判定。</p>
        <div class="impbtns">
          <button class="pbtn" onclick="switchView('intake')">开始状态自评</button>
        </div>
        <p class="pnote" style="margin-top:12px">以后拿到脑电数据，随时可以切到右边那条路再导一份——两份档案会同时留在档案池里。</p>
      </div>
    </div>

    <div class="pathbody ${DATA_PATH === "eeg" ? "" : "hide"}" id="pathEeg">
      <div class="card">
        <h3><span class="layer">路径 2</span> 导入脑电数据</h3>
        <p class="pnote">支持 <code>.csv / .tsv / .txt / .json / .xlsx</code>。首行为表头，含「疲劳度 / 专注潜能 / 压力指数」等字段名，<b>一行生成一条档案</b>。</p>
        <div class="dropzone" id="upZone">
          <input type="file" id="upInput" multiple accept=".csv,.tsv,.txt,.json,.xlsx,.xls" style="display:none">
          <b>点击选择文件</b>，或把文件拖到这里
          <span class="uphint">旧版 .xls 请先在 Excel / WPS 里另存为 .xlsx 或 .csv</span>
        </div>
        <div class="upfeed" id="upFeed"></div>

        <details class="minifold">
          <summary>或者直接粘贴一段数据</summary>
          <textarea class="impta" id="impText" spellcheck="false" placeholder='粘贴形如下方的数据…'></textarea>
          <div class="impbtns">
            <button class="pbtn" id="impRun">解析并入库</button>
            <button class="pbtn ghost" id="impSample">填入示例</button>
          </div>
          <div class="impfeed" id="impFeed"></div>
        </details>

        <div class="judgebox" id="impJudge"><div class="natempty">还没有解析结果。上传或粘贴后，这里显示「数值 → 语义等级 → 判定」的完整链路。</div></div>
      </div>
    </div>

    <details class="advfold">
      <summary><span class="advname">已录入的档案</span><span class="advmeta">${st.total} 份 · 选择 / 删除</span></summary>
      <div class="card advcard">
        <p class="pnote">内置 <b>${st.builtin}</b> 份 · 你添加 <b>${st.added}</b> 份 · 已删除 <b>${st.removed}</b> 份。增删都保存在本机，刷新后仍然有效。</p>
        <div class="impbtns">
          <button class="pbtn ghost" id="poolRestore">恢复默认 ${st.builtin} 份</button>
          <button class="pbtn ghost" id="poolClearAdded">清空我添加的</button>
        </div>
        <div class="poollist" id="poolList"></div>
      </div>
    </details>

    <details class="advfold">
      <summary><span class="advname">原始信号重算</span><span class="advmeta">工程展示 · 浏览器内 FFT</span></summary>
      <div class="card sigwrap">
        <p class="pnote">上面导入的是<b>已有指标</b>。这里不一样：给它一段<b>原始电压</b>，浏览器自己做去趋势、加窗、傅里叶变换，把频段占比算出来。</p>
        <div id="sigBody"></div>
      </div>
    </details>
  `;

  // 两条路径切换
  box.querySelectorAll(".pathcard").forEach(c => {
    c.onclick = () => {
      DATA_PATH = c.dataset.p;
      box.querySelectorAll(".pathcard").forEach(x => x.classList.toggle("active", x === c));
      $("pathNone").classList.toggle("hide", DATA_PATH !== "none");
      $("pathEeg").classList.toggle("hide", DATA_PATH !== "eeg");
    };
  });

  const rs = $("poolRestore");
  if(rs) rs.onclick = () => restoreDefaults();
  const ca = $("poolClearAdded");
  if(ca) ca.onclick = () => clearAdded();

  const zone = $("upZone"), input = $("upInput");
  if(zone && input){
    zone.onclick = () => input.click();
    input.onchange = () => { handleUpload(input.files, $("upFeed")); input.value = ""; };
    zone.ondragover = e => { e.preventDefault(); zone.classList.add("on"); };
    zone.ondragleave = () => zone.classList.remove("on");
    zone.ondrop = e => {
      e.preventDefault(); zone.classList.remove("on");
      handleUpload(e.dataTransfer.files, $("upFeed"));
    };
  }

  const sm = $("impSample");
  if(sm) sm.onclick = () => { $("impText").value = SAMPLE_IMPORT; };
  const rn = $("impRun");
  if(rn) rn.onclick = runImport;

  renderPoolList();
  if(typeof renderSigView === "function") renderSigView();
}

/* ---------- 档案池列表（选择 / 删除） ---------- */
function renderPoolList(){
  const box = $("poolList");
  if(!box) return;
  const pool = allRecords();
  const cnt = $("poolCnt");
  if(cnt) cnt.textContent = pool.length + " 份";

  if(!pool.length){
    box.innerHTML = `<div class="natempty">档案池是空的。点「恢复默认」即可还原内置档案。</div>`;
    return;
  }

  const act = activeRecord();
  const activeId = act ? act.档案编号 : "";

  box.innerHTML = pool.map(r => {
    const t = r.语义标签 || {};
    const mine = isUserAdded(r.档案编号);
    return `<div class="prow ${r.档案编号 === activeId ? "active" : ""}" data-subj="${r.档案编号}">
      <span class="psubj">${r.档案编号}</span>
      ${r.姓名 ? `<span class="pname">${r.姓名}</span>` : ""}
      <span class="ptag ${mine ? "user" : "builtin"}">${mine ? "我添加" : "内置"}</span>
      <span class="pmeta">${r.采集时段 || "—"} · 疲劳 ${t.疲劳等级 || "—"} · 专注 ${t.专注等级 || "—"}</span>
      <span class="pbtns">
        <button class="mini" data-act="sel">选择</button>
        <button class="mini del" data-act="del">删除</button>
      </span>
    </div>`;
  }).join("");

  box.onclick = e => {
    const btn = e.target.closest("button[data-act]");
    if(!btn) return;
    const row = btn.closest(".prow");
    const subj = row ? row.dataset.subj : "";
    if(!subj) return;
    if(btn.dataset.act === "sel"){
      selectRecord(subj);
      renderPoolList();
    } else {
      removeRecord(subj);
    }
  };
}

/* ---------- 粘贴解析 → 入库 → 判定 ---------- */
function runImport(){
  const feed = $("impFeed");
  const parsed = parseEEGInput($("impText").value);

  if(!parsed.ok){
    feed.className = "impfeed bad";
    feed.innerHTML = `✗ ${parsed.error}`;
    return;
  }

  const { metrics, lack } = normalizeMetrics(parsed.metrics);
  feed.className = "impfeed ok";
  feed.innerHTML = `✓ 识别为 <b>${parsed.format}</b> 格式，解析到 ${Object.keys(parsed.metrics).length} 个字段${
    lack.length ? `，缺少：${lack.join(" / ")}（按「中」兜底）` : "，关键字段齐全"}`;

  const rec = makeProvisionalRecord(metrics);
  rec._note = "由粘贴数据生成";
  renderedTempRecord(rec);      // 分配编号 + 入池 + 设为当前档案

  const rows = ["疲劳度", "专注潜能", "压力指数"].map(f => {
    const v = metrics[f];
    const lv = v !== undefined ? toLevel(f, v) : null;
    const th = THRESHOLDS[f];
    const range = f === "专注潜能" ? "≥75 高 / <50 低" : "≥65 高 / <40 低";
    return `<tr>
      <td>${th.label}</td>
      <td><b>${v !== undefined ? v + th.unit : "—"}</b></td>
      <td style="color:var(--ink3);font-size:11.5px">${range}</td>
      <td><span class="lvpill ${lv === "高" ? "hi" : lv === "低" ? "lo" : "mid"}">${lv || "中*"}</span></td>
    </tr>`;
  }).join("");

  const probe = "我感觉学不动了";
  const intentInfo = scoreIntent(probe);
  const res = judge(intentInfo.intent, rec, coachEnabled);

  $("impJudge").innerHTML = `
    <div class="impverdict ${verdictBadgeClass(res.verdict)}">
      <span class="ivl">判定结果</span>
      <span class="ivv">${res.verdict}</span>
    </div>
    <table class="imptable">
      <thead><tr><th>维度</th><th>输入值</th><th>参考区间</th><th>语义等级</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${lack.length ? `<div class="impwarn">带 * 的等级为缺失字段兜底值，判定时请以完整数据为准。</div>` : ""}
    <div class="flow">
      ${res.steps.map((s, i) => `
        <div class="fl ${s.on ? "on" : ""}">
          <span class="n">${i + 1}</span>
          <span class="t"><b>${s.name}</b> ${s.detail}</span>
        </div>`).join("")}
    </div>
    <div class="impmeta">已入池为 <code>${rec.档案编号}</code>（探测语句：<code>${probe}</code> → 识别为「${intentInfo.intent}」）</div>
    <div class="impbtns"><button class="pbtn" id="impToChat">用这份档案去对话 →</button></div>`;

  const go = $("impToChat");
  if(go) go.onclick = () => {
    switchView("demo");
    addMsg("bot", `<p>已切换到 <strong>${rec.档案编号}</strong>（疲劳 ${rec.厂商指标.疲劳度}% · 专注 ${rec.厂商指标.专注潜能}%）。</p>
      <p>这份档案已写入本地档案池，右侧画像与后续对话都会使用它。</p>`);
  };
}

/* 现场档案：分配编号 → 写入档案池（持久化）→ 设为当前生效档案 */
let tempRecord = null;
function renderedTempRecord(rec){
  assignUserIds([rec]);            // 分配 USER-xxx 编号
  addRecords(rec);                 // 写入本地档案池
  tempRecord = rec;                // 设为当前生效档案（优先于下拉选择）
  if($("tempTag")) $("tempTag").classList.add("show");
  // 下拉同步选中这份新档案，避免「面板显示新档案、下拉停在未选择」
  if(typeof initSubjects === "function") initSubjects();
  if(typeof renderPanel === "function") renderPanel();
  if(typeof renderPoolList === "function") renderPoolList();
}
