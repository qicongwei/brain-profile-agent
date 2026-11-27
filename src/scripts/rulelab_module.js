/* ============================================================================
   F4 · 规则实验台
   目的：把判定阈值当成可调参数，改完立刻算出对全部档案的影响面。
   回应「这不就是 if-else」：if-else 的问题不是用了条件判断，
   而是规则被钉死在代码里、无法修改也无法评估改动后果。
   这里阈值是参数 → 改完能算出谁受影响 → 结论可审计、可调、可回滚。
   实现要点：仍然调用同一个 judge()，只替换档案的语义等级，不另写判定逻辑。
   ============================================================================ */

const LAB_FAT_DEFAULT = 65;
const LAB_FOC_DEFAULT = 75;

const LAB_LABEL = {
  "真性疲劳": "真性疲劳",
  "假性疲劳": "假性疲劳",
  "中性": "中性",
  "假性疲劳_熔断": "熔断",
  "假性疲劳_用户关闭": "仅告知"
};

/* 按给定阈值把数值映射为等级（与 toLevel 同口径，除可调的两条线） */
function labLevel(kind, v, fatLine, focLine){
  if(kind === "fat"){
    if(v >= fatLine) return "高";
    return v < 40 ? "低" : "中";
  }
  if(v >= focLine) return "高";
  return v < 50 ? "低" : "中";
}

/* 用替换后的语义等级调用真正的 judge() */
function labJudge(r, fatLv, focLv){
  const t = r.语义标签 || {};
  const rec = {
    档案编号: r.档案编号,
    语义标签: { 神经特质: t.神经特质, 疲劳等级: fatLv, 专注等级: focLv, 压力等级: t.压力等级 },
    厂商指标: r.厂商指标
  };
  const saved = STATE.consecutiveFatigue;
  STATE.consecutiveFatigue = 0;
  const out = judge("疲劳表达", rec, true);
  STATE.consecutiveFatigue = saved;
  return out.verdict;
}

/* 档案在当前阈值下的基准结论 */
function labBase(r){
  const t = r.语义标签 || {};
  if(t.疲劳等级 === "高") return "真性疲劳";
  if(t.专注等级 === "高") return "假性疲劳";
  return "中性";
}

/* 计算全部档案在给定阈值下的结论 */
function labCompute(fatLine, focLine){
  const pool = (typeof allRecords === "function") ? allRecords() : RECORDS;
  return pool.filter(r => r && r.厂商指标).map(r => {
    const f = Number(r.厂商指标.疲劳度) || 0;
    const a = Number(r.厂商指标.专注潜能) || 0;
    const fatLv = labLevel("fat", f, fatLine, focLine);
    const focLv = labLevel("foc", a, fatLine, focLine);
    const now = LAB_LABEL[labJudge(r, fatLv, focLv)] || "—";
    const was = LAB_LABEL[labBase(r)] || "—";
    return { r, f, a, fatLv, focLv, was, now, changed: was !== now };
  });
}

function updateRuleLab(){
  const sf = $("labFat"), sk = $("labFoc");
  if(!sf || !sk) return;
  const fatLine = +sf.value, focLine = +sk.value;
  if($("labFatVal")) $("labFatVal").textContent = fatLine;
  if($("labFocVal")) $("labFocVal").textContent = focLine;

  const rows = labCompute(fatLine, focLine);
  const changed = rows.filter(x => x.changed);

  if($("labSum")){
    $("labSum").innerHTML = changed.length
      ? `<div class="labcount">阈值调整后，<b>${changed.length} / ${rows.length}</b> 份档案的结论发生变化</div>
         <div class="lablist">${changed.map(x =>
            `<div class="labitem"><span>${x.r.姓名 || x.r.档案编号}</span>
             <span class="labfrom">${x.was}</span><span class="labarrow">→</span>
             <span class="labto">${x.now}</span></div>`).join("")}</div>`
      : `<div class="labcount ok">阈值调整后，<b>没有任何档案的结论变化</b><br>
         <span class="labsub">说明这两条线在这批数据上的位置不敏感——右下方的表格可以看到每个档案离边界有多远。</span></div>`;
  }

  if($("labBody")){
    $("labBody").innerHTML = rows.map(x => `
      <tr class="${x.changed ? "labchgrow" : ""}">
        <td>${x.r.档案编号}</td>
        <td>${x.r.姓名 || "—"}</td>
        <td>${x.f}% <span class="lablv">${x.fatLv}</span></td>
        <td>${x.a}% <span class="lablv">${x.focLv}</span></td>
        <td>${x.was}</td>
        <td class="${x.changed ? "labnow" : ""}">${x.now}</td>
        <td class="${x.changed ? "labflag" : "labno"}">${x.changed ? "变化" : "—"}</td>
      </tr>`).join("");
  }
}

function resetRuleLab(){
  const sf = $("labFat"), sk = $("labFoc");
  if(sf) sf.value = LAB_FAT_DEFAULT;
  if(sk) sk.value = LAB_FOC_DEFAULT;
  updateRuleLab();
}

function renderRuleLab(){
  const box = $("labWrap");
  if(!box) return;
  box.innerHTML = `
    <div class="card" style="margin-top:12px">
      <h3><span class="layer">实验</span> 规则实验台 · 阈值是参数，不是写死的分支</h3>
      <p class="pnote">判定用到的两条线可以改：改完立刻算出<b>这份数据里有多少人的结论会变</b>。这正是「规则引擎」与「一堆 if-else」的差别——后者改一个数要动代码、也无法预知后果。</p>
      <div class="labgrid">
        <div>
          <div class="sbrow">
            <div class="sbrowtop"><span class="sbname">疲劳高危线</span><span class="sbval" id="labFatVal">${LAB_FAT_DEFAULT}</span></div>
            <input type="range" class="sbslider" id="labFat" min="40" max="90" step="1" value="${LAB_FAT_DEFAULT}">
            <div class="sbhint">默认 65。调低 → 更早触发强制休息</div>
          </div>
          <div class="sbrow">
            <div class="sbrowtop"><span class="sbname">专注高危线</span><span class="sbval" id="labFocVal">${LAB_FOC_DEFAULT}</span></div>
            <input type="range" class="sbslider" id="labFoc" min="50" max="95" step="1" value="${LAB_FOC_DEFAULT}">
            <div class="sbhint">默认 75。调高 → 更少人进入可督促区</div>
          </div>
          <button class="pbtn ghost" onclick="resetRuleLab()">恢复默认阈值</button>
        </div>
        <div class="labsum" id="labSum"></div>
      </div>
      <table class="imptable labtable">
        <thead><tr><th>编号</th><th>姓名</th><th>疲劳（等级）</th><th>专注（等级）</th><th>原结论</th><th>新结论</th><th>变化</th></tr></thead>
        <tbody id="labBody"></tbody>
      </table>
      <p class="pnote" style="margin-top:9px">判定仍然调用<b>同一个 <code>judge()</code></b>——实验台只替换档案的语义等级，没有另写一套规则。所以「实验台上怎么判，正式对话里就怎么判」是同一段代码，不是承诺。</p>
    </div>`;

  const sf = $("labFat"), sk = $("labFoc");
  if(sf && sk){
    sf.oninput = updateRuleLab;
    sk.oninput = updateRuleLab;
    updateRuleLab();
  }
}
