/* ============================================================
   本地大模型层（浏览器内离线推理）
   ------------------------------------------------------------
   与 llm_module.js 的关系：
     - llm_module 负责「在线 API」与「离线规则」两条路
     - 本模块新增第三条：本地权重 + 浏览器内推理，全程不联网

   三条路的分工（这是作品的核心主张，不是技术细节）：
     判断 → 规则引擎（judge），永远可解释、可审计
     表达 → 本地模型（本模块），把判断说成人话
     兜底 → 模板话术（buildReply），模型挂了也不影响结论

   因此本模块有一条铁律：
     模型**不允许改变判定结论**，只能组织语言。
     模型输出还要过一遍「数字一致性」与「安全语」后校验。
   ============================================================ */

const LOCAL_LLM = {
  status: "idle",        // idle | loading | ready | error
  error: "",
  model: "qwen2.5-0.5b",
  device: "auto",        // auto | webgpu | wasm
  resolvedDevice: "",
  progress: 0,
  progressText: "",
  pipe: null,
  loadMs: 0,
  stats: { calls: 0, tokens: 0, ms: 0 },

  catalog: [
    { id: "qwen2.5-0.5b", label: "Qwen2.5-0.5B", size: "461 MB", note: "加载快，日常对话够用" },
    { id: "qwen2.5-1.5B", label: "Qwen2.5-1.5B", size: "1.2 GB", note: "表达更自然，加载慢一档" }
  ]
};
// 修正 id（避免手误）
LOCAL_LLM.catalog[1].id = "qwen2.5-1.5b";

/* ---------- 环境自检：能不能跑、跑多快的前提 ---------- */
async function localEnvProbe(){
  const cores = navigator.hardwareConcurrency || 1;
  const isolated = typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated : false;
  const sab = typeof SharedArrayBuffer !== "undefined";
  let gpu = null, f16 = false, maxBuf = 0;

  if (navigator.gpu) {
    try {
      const ad = await navigator.gpu.requestAdapter();
      if (ad) {
        const info = ad.info || {};
        gpu = (info.vendor || "") + (info.architecture ? " " + info.architecture : "") || "可用";
        f16 = ad.features.has("shader-f16");
        maxBuf = ad.limits.maxStorageBufferBindingSize || 0;
      }
    } catch (e) { gpu = null; }
  }
  return { cores, isolated, sab, gpu, f16, maxBuf };
}

/* ---------- 加载运行时（只加载一次） ---------- */
let _tfm = null;

async function loadTFM(){
  if (_tfm) return _tfm;
  const mod = await import("./vendor/transformers.min.js");
  const { env } = mod;

  // 全本地：禁止任何联网回退，否则"离线"就是假的
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = new URL("./models/", location.href).href;
  env.useBrowserCache = false;

  // 默认从 jsDelivr 拉 ORT 运行时，改成本地。
  // 必须用绝对 URL：transformers.js 会以自身所在目录为基准再拼一次，
  // 给相对路径会变成 /vendor/vendor/ort/（踩过）
  env.backends.onnx.wasm.wasmPaths = new URL("./vendor/ort/", location.href).href;

  // 跨源隔离后才有 SharedArrayBuffer → 多线程；否则只能单线程
  const isolated = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated;
  env.backends.onnx.wasm.numThreads = isolated
    ? Math.min(8, Math.max(1, navigator.hardwareConcurrency || 2))
    : 1;

  _tfm = mod;
  return mod;
}

/* ---------- 选后端 ----------
   默认走 WASM，不是保守，是实测结论：
   WebGPU 在 Intel 集显（gen-12lp）上三种量化精度都出现数值错误，
   Chrome 138 / 148 两个版本复现，输出会从"答问题"漂移成"复述提示词"；
   而且部分算子回退 CPU 后，速度反而不如 WASM 多线程。
   用户可在设置里手动切 WebGPU（换到独显机器或许更好）。 */
async function pickDevice(){
  if (LOCAL_LLM.device === "webgpu") return "webgpu";
  return "wasm";
}

/* ---------- 加载模型 ---------- */
async function loadLocalModel(force){
  if (LOCAL_LLM.status === "loading") return LOCAL_LLM.pipe;
  if (LOCAL_LLM.pipe && !force) return LOCAL_LLM.pipe;

  LOCAL_LLM.status = "loading";
  LOCAL_LLM.error = "";
  LOCAL_LLM.progress = 0;
  LOCAL_LLM.progressText = "准备运行时…";
  renderLocalPanel();

  const t0 = performance.now();
  try {
    const mod = await loadTFM();
    const device = await pickDevice();
    LOCAL_LLM.resolvedDevice = device;
    LOCAL_LLM.progressText = "加载权重（首次需要把 " +
      (LOCAL_LLM.model === "qwen2.5-1.5b" ? "1.2 GB" : "461 MB") +
      " 读进内存，约 30–60 秒）…";
    renderLocalPanel();

    const pipe = await mod.pipeline("text-generation", LOCAL_LLM.model, {
      device,
      dtype: "q4f16",
      progress_callback: p => {
        if (p.status === "progress" && p.progress != null) {
          LOCAL_LLM.progress = Math.round(p.progress);
          LOCAL_LLM.progressText = "读取 " + (p.file || "") + " · " + LOCAL_LLM.progress + "%";
          renderLocalPanel();
        } else if (p.status === "done") {
          LOCAL_LLM.progressText = "初始化计算图…";
          renderLocalPanel();
        }
      }
    });

    LOCAL_LLM.pipe = pipe;
    LOCAL_LLM.status = "ready";
    LOCAL_LLM.loadMs = Math.round(performance.now() - t0);
    LOCAL_LLM.progressText = "";
    renderLocalPanel();
    updateModeBadge();
    return pipe;
  } catch (e) {
    LOCAL_LLM.status = "error";
    LOCAL_LLM.error = String((e && e.message) || e).slice(0, 240);
    LOCAL_LLM.progressText = "";
    renderLocalPanel();
    updateModeBadge();
    return null;
  }
}

/* ---------- 构造 prompt ----------
   0.5B 这个量级的模型，让它「自由作答」必然跑偏（实测会自己编原因、
   给饮食睡眠建议、写到 300 字还停不下来）。所以任务降一级：
   规则引擎先写出一份完整的参考回答，模型只做「改写成口语」。
   这样模型仍然待在表达层，但不会越权、不会啰嗦。 */
function buildLocalPrompt(userText, r, verdictInfo, dlg){
  const t = r.语义标签 || {}, m = r.厂商指标 || {};

  // 事实只留会影响表达的关键几项，太长反而干扰小模型
  const facts = [
    `疲劳度 ${m.疲劳度}%（${t.疲劳等级}）`,
    `专注潜能 ${m.专注潜能}%（${t.专注等级}）`,
    `压力指数 ${m.压力指数}%（${t.压力等级}）`,
    `神经特质 ${t.神经特质 || "-"}`
  ];

  // 参考回答：由规则引擎生成，模型只需要改写
  let ref = "";
  if (verdictInfo && typeof buildReply === "function") {
    try {
      const br = buildReply(verdictInfo.verdict, r, userText, verdictInfo, verdictInfo.intent);
      ref = stripHtml(br.text || "").replace(/\s+/g, " ").slice(0, 220);
    } catch (e) {}
  }
  if (!ref && dlg && dlg.text) {
    ref = stripHtml(dlg.text).replace(/\s+/g, " ").slice(0, 220);
  }

  const sys = `你是改写助手。把【参考回答】改成自然口语，回答【用户问题】。

硬性要求：
- 结论、数字、建议必须与【参考回答】一致。不许新增原因，不许推测作息或心理，不许加饮食运动就医建议。
- 最多三句，不超过 90 字。
- 不复述问题，不客套，不分点，不加标题。
- 直接输出改写后的文字，不要任何前缀。

【事实】
${facts.map(x => "- " + x).join("\n")}`;

  // few-shot：0.5B 对示例的敏感度高于对指令的敏感度。
  // 示例里刻意不放百分数，避免干扰后校验的数字比对。
  const shots = [
    {
      q: "我今晚还能继续学吗？",
      a: "这一轮判定为假性疲劳，可以继续，但你已经连续两次硬顶，建议这一段只做四十五分钟，中间起来走两分钟。",
      o: "这一轮是假性疲劳，不是真撑不住，还能再学一段。不过你连着硬顶两次了，这段就做四十五分钟，中间起来走两分钟。"
    },
    {
      q: "我适合几点学习？",
      a: "你的神经特质是左前额叶主导，深度任务放上午效率最高，机械记忆类任务放下午。",
      o: "你偏思考型，难的科目放上午做最划算，背单词这种挪到下午。"
    }
  ];

  const msgs = [{ role: "system", content: sys }];
  shots.forEach(sh => {
    msgs.push({ role: "user", content: `【用户问题】${sh.q}\n【参考回答】${sh.a}` });
    msgs.push({ role: "assistant", content: sh.o });
  });
  msgs.push({
    role: "user",
    content: `【用户问题】${userText}\n【参考回答】${ref || "（无，请依据事实简短回答）"}`
  });
  return msgs;
}

/* ---------- 调用模型 ---------- */
/* 流式：transformers.js 3.8.1 里 TextStreamer 的 callback_function 不触发，
   但覆写 on_finalized_text 是有效的（实测一天 24 块）。 */
function makeStreamer(onChunk){
  if (!_tfm || !_tfm.TextStreamer || !LOCAL_LLM.pipe || !LOCAL_LLM.pipe.tokenizer) return null;
  const Base = _tfm.TextStreamer;
  const chunks = [];
  class Streamer extends Base {
    on_finalized_text(t){
      if (!t) return;
      chunks.push(t);
      try { onChunk(t); } catch (e) {}
    }
  }
  let st;
  try {
    st = new Streamer(LOCAL_LLM.pipe.tokenizer, {
      skip_prompt: true, skip_special_tokens: true
    });
  } catch (e) {
    return null;
  }
  st.__chunks = chunks;
  return st;
}

async function localGenerate(messages, opts){
  const pipe = LOCAL_LLM.pipe;
  if (!pipe) return { ok: false, error: "模型未加载" };

  const maxNew = (opts && opts.maxNewTokens) || 220;
  const onChunk = opts && opts.onChunk;
  const t0 = performance.now();

  try {
    const args = {
      max_new_tokens: maxNew,
      do_sample: true,
      temperature: 0.4,
      top_p: 0.85,
      repetition_penalty: 1.15
    };
    let streamer = null;
    if (onChunk) {
      streamer = makeStreamer(onChunk);
      if (streamer) args.streamer = streamer;
    }

    const out = await pipe(messages, args);

    // 有流式就用分块拼出来的文本（更可靠），否则回退解析返回值
    let text = "";
    if (streamer && streamer.__chunks && streamer.__chunks.length) {
      text = streamer.__chunks.join("");
    } else {
      const g = out && out[0] ? out[0].generated_text : null;
      if (Array.isArray(g)) {
        const last = g[g.length - 1];
        text = (last && last.content) || "";
      } else if (typeof g === "string") {
        text = g;
      }
    }

    // 有些版本会把整段对话回传，保险起见剥掉可能残留的模板标记
    text = text.replace(/<\|im_start\|>[\s\S]*$/g, "")
               .replace(/<\|im_end\|>/g, "")
               .trim();

    const ms = Math.round(performance.now() - t0);
    LOCAL_LLM.stats.calls++;
    LOCAL_LLM.stats.ms += ms;
    LOCAL_LLM.stats.tokens += text.length;

    if (!text) return { ok: false, error: "模型返回空内容", ms };
    return { ok: true, text, ms };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 240) };
  }
}

/* ---------- 后校验：模型说错话就拦下来 ---------- */
function validateLocalOutput(text, r, verdict){
  const issues = [];

  // ① 数字一致性：出现百分数就必须在档案里能找到
  const m = r.厂商指标 || {};
  const allowed = new Set([
    String(m.疲劳度), String(m.专注潜能), String(m.压力指数)
  ]);
  if (r.原生指标 && r.原生指标.脑区均衡度 != null) allowed.add(String(r.原生指标.脑区均衡度));
  if (r.实测频段 && r.实测频段.慢波 != null) allowed.add(String(r.实测频段.慢波));

  const nums = text.match(/(\d{1,3})\s*%/g) || [];
  nums.forEach(x => {
    const v = x.replace(/[^\d]/g, "");
    // 允许阈值类的固定数字（65 / 55 是判定阈值，出现在解释里是合理的）
    if (!allowed.has(v) && !["65", "55", "60", "70", "79", "80"].includes(v)) {
      issues.push("数字 " + v + "% 不在档案中");
    }
  });

  // ② 安全语：判真性疲劳时不得出现鼓励
  if (verdict === "真性疲劳" &&
      /(加油|坚持一下|再撑|继续学|别放弃|你可以的|冲一把)/.test(text)) {
    issues.push("真性疲劳时出现督促性表述");
  }

  return issues;
}

/* ---------- 结论冲突：模型不许推翻判定 ----------
   实测 0.5B 会出现「判定说可继续，它却说应该暂停」的情况。
   这不是措辞问题，是结论被改了。规则引擎有一票否决权。 */
function verdictConflict(text, verdict){
  if (!text) return "输出为空";
  if (text.trim().length < 8) return "输出过短，无法判断";

  if (verdict === "假性疲劳" &&
      /(必须停|不要再学|立刻休息|不该继续|暂停学习|停止学习|需要休息|先去睡)/.test(text)) {
    return "判定为「可继续」，回答却建议停止";
  }
  if (verdict === "真性疲劳" &&
      /(可以继续|再学一段|还能坚持|接着做|再撑一下|没问题，继续)/.test(text)) {
    return "判定为「应停止」，回答却建议继续";
  }
  return null;
}

/* ---------- 主入口：本地模型作答（带流式） ---------- */
async function reasonLocal(userText, r){
  // 1) 判定永远先由规则引擎做——模型无权改判
  const intentInfo = scoreIntent(userText);
  const res = judge(intentInfo.intent, r, coachEnabled);

  if (res.verdict === "假性疲劳") STATE.consecutiveFatigue++;
  if (res.verdict === "真性疲劳") {
    coachEnabled = false;
    if ($("coachSwitch")) $("coachSwitch").checked = false;
    if ($("coachState")) $("coachState").textContent = "督促模式：已关闭（熔断）";
  }
  STATE.lastVerdict = res.verdict;

  // 2) 模型没加载就先加载——第一次会等几十秒，说清楚而不是假装在算
  if (LOCAL_LLM.status !== "ready") {
    const wait = addMsg("bot",
      `<div class="lmwait">本地模型还没加载。<b>首次需要约 30–60 秒</b>把权重读进内存，之后这个页面里就不用再等了。</div>`);
    const pipe = await loadLocalModel();
    if (!pipe) {
      // 加载失败：直接退回规则话术，结论不受影响
      const fb = runOffline(userText, r, "本地模型加载失败（" + LOCAL_LLM.error + "），已退回规则话术");
      const bubble = wait.querySelector(".bubble");
      if (bubble) bubble.innerHTML = verdictBadge(res.verdict) + fb.text + fb.trace;
      return { streamed: true, verdict: res.verdict, steps: res.steps };
    }
    const bubble = wait.querySelector(".bubble");
    if (bubble) bubble.innerHTML = `<div class="lmwait">模型已就绪，正在组织语言…</div>`;
  }

  // 3) 对话层能给出结构化要点就一并注入（指标解读、知识解答等）
  const dlg = (typeof dialogAnswer === "function") ? dialogAnswer(userText, r) : null;

  // 4) 建一个气泡，边生成边填
  const node = addMsg("bot", `<div class="lmthinking">正在组织语言<span class="lmdots"></span></div>`);
  const bubble = node ? node.querySelector(".bubble") : null;

  let acc = "";
  const msgs = buildLocalPrompt(userText, r, res, dlg);
  const gen = await localGenerate(msgs, {
    maxNewTokens: 60,
    onChunk: t => {
      acc += t;
      if (bubble) {
        // 流式阶段用纯文本，避免半小时把半截 markdown 渲染成乱结构
        bubble.textContent = acc;
        const box = $("msgs");
        if (box) box.scrollTop = box.scrollHeight;
      }
    }
  });

  // 5) 模型掉链子 → 立刻退回模板话术，结论不受影响
  if (!gen.ok) {
    const fb = runOffline(userText, r, "本地模型不可用（" + gen.error + "），已退回规则话术");
    if (bubble) bubble.innerHTML = verdictBadge(res.verdict) + fb.text + fb.trace;
    return { streamed: true, verdict: res.verdict, steps: res.steps };
  }

  // 6a) 结论冲突：一票否决，整条回答换成规则话术
  const conflict = verdictConflict(gen.text, res.verdict);
  if (conflict) {
    const fb = runOffline(userText, r, "本地模型改写了判定结论（" + conflict + "），已改用规则话术");
    if (bubble) {
      bubble.innerHTML = verdictBadge(res.verdict) + fb.text + fb.trace +
        `<div class="safefix">本地模型这次的回答与判定冲突（${conflict}），已作废。<br>` +
        `<span class="killed">被丢弃的模型输出：</span>${gen.text.slice(0, 120)}</div>`;
    }
    return { streamed: true, verdict: res.verdict, steps: res.steps };
  }

  // 6b) 后校验：数字不对就标注出来，不让它悄悄改数据
  const issues = validateLocalOutput(gen.text, r, res.verdict);
  let body = mdToHtml(gen.text);
  if (issues.length) {
    body += `<div class="safefix">后校验介入：${issues.join("；")}。判定结论以规则引擎为准。</div>`;
  }

  const modelLabel = LOCAL_LLM.model === "qwen2.5-1.5b" ? "Qwen2.5-1.5B" : "Qwen2.5-0.5B";
  const threads = (typeof crossOriginIsolated !== "undefined" && crossOriginIsolated)
    ? Math.min(8, navigator.hardwareConcurrency || 2) : 1;
  const devLabel = LOCAL_LLM.resolvedDevice === "webgpu"
    ? "WebGPU" : ("WASM · " + threads + " 线程");

  const trace = `<details class="trace"><summary><span class="tri">▶</span>推理链路（本地模型）</summary><div class="body">
      <div class="step"><span class="k">模态</span><span class="v">浏览器内推理 · ${modelLabel}</span></div>
      <div class="step"><span class="k">后端</span><span class="v">${devLabel}</span></div>
      <div class="step"><span class="k">权重来源</span><span class="v">本地文件 · 全程未联网</span></div>
      <div class="step"><span class="k">生成</span><span class="v">${(gen.ms / 1000).toFixed(1)} s · ${gen.text.length} 字 · 流式输出</span></div>
      <div class="step"><span class="k">判定</span><span class="v">仍由规则引擎给出：${res.verdict}</span></div>
      <div class="step"><span class="k">后校验</span><span class="v">${issues.length ? "发现 " + issues.length + " 处问题，已标注" : "数字与安全语均通过"}</span></div>
    </div></details>`;

  if (bubble) {
    bubble.innerHTML = verdictBadge(res.verdict) + body + trace;
    const box = $("msgs");
    if (box) box.scrollTop = box.scrollHeight;
  }

  return { streamed: true, verdict: res.verdict, steps: res.steps };
}

/* ---------- 设置界面 ---------- */
function renderLocalPanel(){
  const box = $("localCfg");
  if (!box) return;

  const st = LOCAL_LLM.status;
  const badge = {
    idle:    '<span class="lmb idle">未加载</span>',
    loading: '<span class="lmb loading">加载中</span>',
    ready:   '<span class="lmb ready">已就绪</span>',
    error:   '<span class="lmb error">加载失败</span>'
  }[st];

  let statusLine = "";
  if (st === "loading") {
    statusLine = `<div class="lmprog"><div class="lmtrack"><i style="width:${LOCAL_LLM.progress}%"></i></div>
      <div class="lmptxt">${LOCAL_LLM.progressText || "准备中…"}</div></div>`;
  } else if (st === "ready") {
    const s = LOCAL_LLM.stats;
    const avg = s.calls ? (s.ms / s.calls / 1000).toFixed(1) : "0";
    statusLine = `<div class="lmok">
      加载 ${(LOCAL_LLM.loadMs / 1000).toFixed(0)} s · 后端 ${LOCAL_LLM.resolvedDevice === "webgpu" ? "WebGPU" : "WASM"}
      ${s.calls ? " · 已生成 " + s.calls + " 次（平均 " + avg + " s）" : ""}</div>`;
  } else if (st === "error") {
    statusLine = `<div class="lmerr">${LOCAL_LLM.error}</div>`;
  }

  box.innerHTML = `
    <div class="cfgrow">
      <label>模型</label>
      <select id="lmSel">
        ${LOCAL_LLM.catalog.map(m =>
          `<option value="${m.id}" ${m.id === LOCAL_LLM.model ? "selected" : ""}>${m.label} · ${m.size} · ${m.note}</option>`
        ).join("")}
      </select>
    </div>
    <div class="cfgrow">
      <label>推理后端</label>
      <select id="lmDev">
        <option value="auto"   ${LOCAL_LLM.device === "auto" ? "selected" : ""}>WASM 多线程（推荐，结果稳定）</option>
        <option value="webgpu" ${LOCAL_LLM.device === "webgpu" ? "selected" : ""}>WebGPU（部分集显有数值问题）</option>
        <option value="wasm"   ${LOCAL_LLM.device === "wasm" ? "selected" : ""}>WASM 单线程（最保守）</option>
      </select>
    </div>
    <div class="lmstatus">${badge}${statusLine}</div>
    <div class="impbtns">
      <button class="pbtn" id="lmLoad">${st === "ready" ? "重新加载" : "加载模型"}</button>
      <button class="pbtn ghost" id="lmTest" ${st === "ready" ? "" : "disabled"}>试说一句</button>
    </div>
    <div class="cfgnote">
      权重在本地 <code>models/</code> 目录，页面不会发出任何网络请求。切换模型或后端需重新加载。
    </div>
    <div class="lmout" id="lmOut"></div>
  `;

  const sel = $("lmSel");
  if (sel) sel.onchange = () => {
    LOCAL_LLM.model = sel.value;
    LOCAL_LLM.pipe = null;
    LOCAL_LLM.status = "idle";
    LOCAL_LLM.stats = { calls: 0, tokens: 0, ms: 0 };
    renderLocalPanel();
    updateModeBadge();
  };

  const dev = $("lmDev");
  if (dev) dev.onchange = () => {
    LOCAL_LLM.device = dev.value;
    LOCAL_LLM.pipe = null;
    LOCAL_LLM.status = "idle";
    renderLocalPanel();
    updateModeBadge();
  };

  const ld = $("lmLoad");
  if (ld) ld.onclick = async () => {
    ld.disabled = true;
    await loadLocalModel(true);
    ld.disabled = false;
  };

  const ts = $("lmTest");
  if (ts) ts.onclick = async () => {
    const out = $("lmOut");
    if (!out) return;
    out.innerHTML = '<div class="lmrun">生成中…</div>';
    const r = activeRecord();
    if (!r) { out.innerHTML = '<div class="lmerr">还没有你的数据，先做一次评估。</div>'; return; }
    const gen = await localGenerate(buildLocalPrompt(
      "用一句话说说我现在的状态，以及该不该继续学。", r, judge("疲劳主诉", r, coachEnabled), null));
    out.innerHTML = gen.ok
      ? `<div class="lmres">${mdToHtml(gen.text)}<div class="lmmeta">${(gen.ms / 1000).toFixed(1)} s · ${gen.text.length} 字</div></div>`
      : `<div class="lmerr">${gen.error}</div>`;
  };
}
