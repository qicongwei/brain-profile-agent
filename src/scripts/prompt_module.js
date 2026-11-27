/* ============================================================
   提示词工程模块（Prompt Engineering）
   本模块是评审项「提示词工程 / AI 应用深度」的主要载体：
   系统性展示系统提示词、输入预处理、Few-Shot、输出约束、参数配置

   ⚠️ 注意：本文件当前不参与构建（不在 rebuild_template.py 的 ENGINE_FILES 中）。
   权威版本位于 engine.js（含 SYSTEM_PROMPT 与 renderPromptView）。
   本文件仅作早期原型与文案参考保留；修改规则文案时请同步 engine.js，
   避免两者漂移。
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

  // 页签切换
  document.querySelectorAll(".tab").forEach(t => {
    t.onclick = () => {
      document.querySelectorAll(".tab").forEach(x => x.classList.remove("active"));
      t.classList.add("active");
      const v = t.dataset.view;
      document.getElementById("viewDemo").classList.toggle("hide", v !== "demo");
      document.getElementById("viewPrompt").classList.toggle("show", v === "prompt");
    };
  });

  // 链路演示
  const btn = el("runPipe");
  if(btn) btn.onclick = runPipelineDemo;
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
  const r = currentSubj;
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
