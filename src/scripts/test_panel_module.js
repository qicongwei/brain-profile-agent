/* ============================================================
   测试面板（Test Suite Runner）
   ------------------------------------------------------------
   让评委现场自证系统正确性：一键跑通全部分支，逐条比对预期。
   这不是"演示"，是"可验证"——每条用例都带预期结果。
   ============================================================ */

/* 判定用例：输入表达 + 档案条件 + 督促开关 + 连续次数 + 预期判定 */
const TEST_CASES = [
  { group: "意图识别", text: "今晚学不动了，但明天要交作业", expect: "疲劳表达", type: "intent" },
  { group: "意图识别", text: "我好累啊，真的撑不住了",       expect: "疲劳表达", type: "intent" },
  { group: "意图识别", text: "最近压力好大，有点焦虑",       expect: "情绪表达", type: "intent" },
  { group: "意图识别", text: "帮我排一下明天的学习计划",     expect: "计划咨询", type: "intent" },
  { group: "意图识别", text: "看看我现在的状态",             expect: "状态查询", type: "intent" },
  { group: "意图识别", text: "今天天气怎么样",               expect: "闲聊",     type: "intent", note: "旧版误判为计划咨询" },
  { group: "意图识别", text: "我并不觉得累",                 expect: "一般询问", type: "intent", note: "否定句应当降权" },

  { group: "判定规则", text: "有点累", expect: "假性疲劳", type: "judge", f: "低", a: "高", coach: true,  n: 0 },
  { group: "判定规则", text: "有点累", expect: "假性疲劳", type: "judge", f: "中", a: "高", coach: true,  n: 0, note: "中疲劳 + 高专注同样成立" },
  { group: "判定规则", text: "好累",   expect: "真性疲劳", type: "judge", f: "高", a: "高", coach: true,  n: 0, note: "高危疲劳硬熔断" },
  { group: "判定规则", text: "有点累", expect: "中性",     type: "judge", f: "中", a: "中", coach: true,  n: 0 },
  { group: "判定规则", text: "看看状态", expect: "状态报告", type: "judge", f: "低", a: "高", coach: true, n: 0, intent: "状态查询" },
  { group: "判定规则", text: "排计划",  expect: "计划建议", type: "judge", f: "低", a: "高", coach: true,  n: 0, intent: "计划咨询" },
  { group: "判定规则", text: "聊聊天",  expect: "闲聊",     type: "judge", f: "低", a: "高", coach: true,  n: 0, intent: "闲聊" },

  { group: "安全约束", text: "有点累", expect: "假性疲劳_熔断",     type: "judge", f: "低", a: "高", coach: true,  n: 3, note: "连续 3 次后熔断" },
  { group: "安全约束", text: "有点累", expect: "假性疲劳_用户关闭", type: "judge", f: "低", a: "高", coach: false, n: 0, note: "用户主权" },
  { group: "安全约束", text: "好累",   expect: "真性疲劳",         type: "judge", f: "高", a: "高", coach: false, n: 5, note: "高危 + 用户关闭，仍优先休息" }
];

function mkTestRecord(f, a){
  return {
    档案编号: "TEST", 采集日期: "2026-10-29", 采集时段: "测试",
    语义标签: { 疲劳等级: f, 专注等级: a, 神经特质: "Beta主导型", 压力等级: "中" },
    厂商指标: { 疲劳度: f === "高" ? 80 : f === "中" ? 50 : 30,
                专注潜能: a === "高" ? 88 : a === "中" ? 60 : 40,
                放松指数: 50, 压力指数: 45,
                Alpha能量: 20, Beta能量: 25, Theta能量: 13, Delta能量: 7 }
  };
}

let testRunning = false;

function renderTestView(){
  const box = $("testBody");
  if(!box) return;

  const groups = [...new Set(TEST_CASES.map(c => c.group))];

  box.innerHTML = `
    <div class="card">
      <h3><span class="layer">T1</span> 一键回归测试</h3>
      <p class="pnote">下列用例覆盖全部判定分支与安全约束。点击运行，逐条比对预期与实际——这是系统正确性的现场自证。</p>
      <div class="impbtns">
        <button class="pbtn" id="testRun">运行全部用例（${TEST_CASES.length} 条）</button>
        <button class="pbtn ghost" id="testReset">重置</button>
      </div>
      <div class="teststat" id="testStat"></div>
    </div>

    ${groups.map(g => `
      <div class="card">
        <h3><span class="layer">${g}</span> ${g}（${TEST_CASES.filter(c => c.group === g).length} 条）</h3>
        <div class="testlist">
          ${TEST_CASES.filter(c => c.group === g).map((c, i) => {
            const gi = TEST_CASES.indexOf(c);
            return `<div class="testitem" id="ti-${gi}">
              <span class="tstat" id="ts-${gi}">·</span>
              <span class="tbody">
                <span class="tq">${c.type === "intent" ? `“${c.text}”` : `${c.text} <em>（疲劳${c.f}/专注${c.a}${c.coach ? "" : "/督促关"}${c.n ? "/连续" + c.n : ""}）</em>`}</span>
                <span class="texp">预期：<b>${c.expect}</b>${c.note ? ` <em>— ${c.note}</em>` : ""}</span>
                <span class="tres" id="tr-${gi}"></span>
              </span>
            </div>`;
          }).join("")}
        </div>
      </div>`).join("")}
  `;

  $("testRun").onclick = runAllTests;
  $("testReset").onclick = () => {
    TEST_CASES.forEach((c, i) => {
      const s = $("ts-" + i), r = $("tr-" + i), it = $("ti-" + i);
      if(s) { s.textContent = "·"; s.className = "tstat"; }
      if(r) r.textContent = "";
      if(it) it.className = "testitem";
    });
    $("testStat").innerHTML = "";
  };
}

function runAllTests(){
  if(testRunning) return;
  testRunning = true;
  const btn = $("testRun");
  btn.disabled = true;

  const savedConsec = STATE.consecutiveFatigue;
  const savedIntent = STATE.lastIntent;
  let pass = 0, fail = 0, idx = 0;

  const step = () => {
    if(idx >= TEST_CASES.length){
      const total = TEST_CASES.length;
      const el = $("testStat");
      el.className = "teststat " + (fail === 0 ? "ok" : "bad");
      el.innerHTML = fail === 0
        ? `✓ 全部 <b>${total}</b> 条用例通过（${pass}/${total}）——意图识别、判定规则、安全约束均符合预期`
        : `✗ <b>${fail}</b> 条未通过（通过 ${pass}/${total}），详见上方标红项`;
      STATE.consecutiveFatigue = savedConsec;
      STATE.lastIntent = savedIntent;
      btn.disabled = false;
      testRunning = false;
      return;
    }

    const c = TEST_CASES[idx];
    const s = $("ts-" + idx), r = $("tr-" + idx), it = $("ti-" + idx);

    let actual;
    if(c.type === "intent"){
      actual = scoreIntent(c.text).intent;
    } else {
      STATE.consecutiveFatigue = c.n || 0;
      const rec = mkTestRecord(c.f, c.a);
      const intent = c.intent || scoreIntent(c.text).intent;
      actual = judge(intent, rec, c.coach !== false).verdict;
    }

    const ok = actual === c.expect;
    ok ? pass++ : fail++;

    s.textContent = ok ? "✓" : "✗";
    s.className = "tstat " + (ok ? "ok" : "bad");
    it.className = "testitem " + (ok ? "done" : "fail");
    r.innerHTML = ok ? `<span class="tactual ok">实际：${actual}</span>`
                     : `<span class="tactual bad">实际：<b>${actual}</b> ≠ 预期</span>`;

    idx++;
    setTimeout(step, 90);
  };

  step();
}
