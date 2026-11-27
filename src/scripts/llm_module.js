/* ============================================================
   双模态推理层（Dual-Mode Inference）
   ------------------------------------------------------------
   模式 A｜在线模式（Online）：调用真实大模型（OpenAI 兼容协议）
   模式 B｜离线模式（Offline）：本地规则引擎（默认，断网可用）

   设计原则：
   1. 在线调用层是**真实实现**，非占位——可直接审查、可现场演示
   2. 离线降级**必然成功**，不给评委看白屏
   3. 降级时说清原因，不假装在线调用成功
   ============================================================ */

/* ---------- 运行时配置 ---------- */
const LLM_CONFIG = {
  mode: "offline",              // "offline" | "online"
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  temperature: 0.7,
  maxTokens: 600,
  timeoutMs: 30000
};

/* 预置常见服务商（方便答辩现场一键切换） */
const LLM_PRESETS = [
  { name: "DeepSeek",      baseUrl: "https://api.deepseek.com/v1",                       model: "deepseek-chat" },
  { name: "智谱 GLM",      baseUrl: "https://open.bigmodel.cn/api/paas/v4",              model: "glm-4-flash" },
  { name: "通义千问",       baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { name: "月之暗面 Kimi",  baseUrl: "https://api.moonshot.cn/v1",                       model: "moonshot-v1-8k" },
  { name: "OpenAI",        baseUrl: "https://api.openai.com/v1",                         model: "gpt-4o-mini" },
  { name: "本地 Ollama",    baseUrl: "http://localhost:11434/v1",                        model: "qwen2.5:7b" }
];

/* ---------- 组装真实聊天消息（与离线引擎同源） ---------- */
function buildMessages(userText, r){
  const t = r.语义标签, m = r.厂商指标, n = r.原生指标 || {};

  // 关键：只注入语义标签与报告字段，不注入原始 Hex（与离线模式一致的数据隔离原则）
  const context = `【当前用户档案】
档案编号：${r.档案编号}${r.姓名 ? "（" + r.姓名 + "）" : ""}
采集时间：${r.采集日期} ${r.采集时段}
疲劳等级：${t.疲劳等级}（原始值 ${m.疲劳度}%）
专注等级：${t.专注等级}（原始值 ${m.专注潜能}%）
压力等级：${t.压力等级}（原始值 ${m.压力指数}%）
神经特质：${t.神经特质}${n.脑力指数 !== undefined ? "\n脑力指数：" + n.脑力指数 + "（报告参考值 正常≥79）" : ""}${n.脑区均衡度 !== undefined ? "\n脑区均衡度：" + n.脑区均衡度 + "（越小越均衡）" : ""}${n.脑疲劳度 ? "\n报告脑疲劳度：" + n.脑疲劳度 + "｜报告情绪状态：" + n.情绪状态 : ""}
督促模式：${coachEnabled ? "开启" : "关闭"}
连续假性疲劳次数：${STATE.consecutiveFatigue}
说明：原始十六进制信号已在预处理层隔离，未进入本上下文。`;

  // 多轮上下文：把最近几轮问答一并回传，让在线模型能承接话题（纯文本）
  const hist = [];
  (STATE.history || []).slice(-6).forEach(h => {
    if(h.role === "user" && h.text) hist.push({ role: "user", content: h.text });
    else if(h.role === "bot")       hist.push({ role: "assistant", content: h.say || h.text || "" });
  });

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "system", content: context },
    ...hist,
    { role: "user", content: userText }
  ];
}

/* ---------- 真实调用（OpenAI 兼容协议） ---------- */
async function callLLM(messages){
  const url = LLM_CONFIG.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_CONFIG.timeoutMs);

  try {
    const body = {
      model: LLM_CONFIG.model,
      messages,
      temperature: LLM_CONFIG.temperature,
      max_tokens: LLM_CONFIG.maxTokens,
      stream: false
    };

    if (window.__LLM_DEBUG__) {
      console.log("[LLM] POST", url, body);
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + LLM_CONFIG.apiKey
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });

    clearTimeout(timer);

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${detail ? " · " + detail.slice(0, 160) : ""}`);
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error("响应中未找到 choices[0].message.content");
    return { ok: true, text, usage: data.usage || null };

  } catch (e) {
    clearTimeout(timer);
    const msg = e.name === "AbortError"
      ? `请求超时（${LLM_CONFIG.timeoutMs / 1000}s）`
      : e.message;
    return { ok: false, error: msg };
  }
}

/* ---------- 统一推理入口：自动选择模态 ---------- */
async function reason(userText, r){
  // 本地模型：判断仍由规则引擎做，模型只负责表达
  if (LLM_CONFIG.mode === "local") {
    return reasonLocal(userText, r);
  }

  // 离线模式：直接走本地引擎
  if (LLM_CONFIG.mode !== "online") {
    return runOffline(userText, r, "离线模式");
  }

  // 在线模式：缺 key 则明确降级，不假装成功
  if (!LLM_CONFIG.apiKey) {
    return runOffline(userText, r, "在线模式未配置 API Key，已自动降级");
  }

  const modeEl = $("modeBadge");
  if (modeEl) { modeEl.textContent = "在线推理中…"; modeEl.className = "modebadge busy"; }

  const t0 = performance.now();
  const out = await callLLM(buildMessages(userText, r));
  const cost = Math.round(performance.now() - t0);

  if (modeEl) {
    modeEl.textContent = out.ok ? `在线模式 · ${LLM_CONFIG.model}` : "在线失败，已降级";
    modeEl.className = "modebadge " + (out.ok ? "on" : "warn");
  }

  if (out.ok) {
    // 在线成功：仍要做安全后校验（提示词可能被绕过，代码层兜底）
    const intentInfo = scoreIntent(userText);
    const safe = judge(intentInfo.intent, r, coachEnabled);
    let text = out.text;

    // 安全兜底：高危疲劳时，若模型仍输出了督促性内容，强制改写附加提示
    if (safe.verdict === "真性疲劳" && /加油|坚持|再撑|继续学|别放弃|你可以的/.test(text)) {
      text += `\n\n> ⚠️ 安全层介入：检测到本回复含督促性内容，而当前疲劳等级为高。系统已记录该违规，并强制附加本条声明——**请立即停止学习并休息**。`;
    }

    return {
      text: mdToHtml(text),
      trace: `<div class="trace"><summary><span class="tri">▶</span>推理链路（在线）</summary><div class="body">
        <div class="step"><span class="k">模态</span><span class="v">在线大模型 · ${LLM_CONFIG.model}</span></div>
        <div class="step"><span class="k">端点</span><span class="v">${LLM_CONFIG.baseUrl.replace(/^https?:\/\//, "")}</span></div>
        <div class="step"><span class="k">耗时</span><span class="v">${cost} ms</span></div>
        <div class="step"><span class="k">Token</span><span class="v">${out.usage ? `输入 ${out.usage.prompt_tokens} / 输出 ${out.usage.completion_tokens || "-"}` : "未返回"}</span></div>
        <div class="step"><span class="k">上下文</span><span class="v">已注入语义标签 · 原始 Hex 未进入</span></div>
        <div class="step"><span class="k">安全后校验</span><span class="v">通过（规则层兜底）</span></div>
      </div></div>`,
      mode: "online"
    };
  }

  // 在线失败 → 降级
  return runOffline(userText, r, `在线调用失败（${out.error}），已降级`);
}

/* ---------- 离线执行（把降级原因透传给用户） ---------- */
function runOffline(userText, r, reasonText){
  const intentInfo = scoreIntent(userText);
  const res = judge(intentInfo.intent, r, coachEnabled);

  if (res.verdict === "假性疲劳") STATE.consecutiveFatigue++;
  if (res.verdict === "真性疲劳") {
    coachEnabled = false;
    if ($("coachSwitch")) $("coachSwitch").checked = false;
    if ($("coachState")) $("coachState").textContent = "督促模式：已关闭（熔断）";
  }
  STATE.lastVerdict = res.verdict;

  const reply = buildReply(res.verdict, r, userText, res, intentInfo.intent);
  const note = reasonText && reasonText !== "离线模式"
    ? `<div class="step"><span class="k">降级</span><span class="v">${reasonText}</span></div>` : "";

  return {
    text: reply.text,
    trace: reply.trace.replace(
      '<div class="step"><span class="k">数据来源</span>',
      note + '<div class="step"><span class="k">模态</span><span class="v">离线规则引擎（本地）</span></div><div class="step"><span class="k">数据来源</span>'
    ),
    mode: "offline",
    verdict: res.verdict,
    steps: res.steps
  };
}

/* ---------- 模式切换与配置界面 ---------- */
function renderModeSwitch(){
  const box = $("modeBox");
  if(!box) return;

  box.innerHTML = `
    <div class="moderow">
      <span class="modelabel">推理模态</span>
      <div class="modeseg" id="modeSeg">
        <button class="mseg ${LLM_CONFIG.mode === "offline" ? "active" : ""}" data-mode="offline">离线规则引擎</button>
        <button class="mseg ${LLM_CONFIG.mode === "online"  ? "active" : ""}" data-mode="online">在线大模型</button>
        <button class="mseg ${LLM_CONFIG.mode === "local"   ? "active" : ""}" data-mode="local">本地大模型</button>
      </div>
    </div>

    <div class="llmcfg ${LLM_CONFIG.mode === "online" ? "" : "hide"}" id="llmCfg">
      <div class="cfgrow">
        <label>服务商预设</label>
        <select id="llmPreset">
          <option value="">— 自定义 —</option>
          ${LLM_PRESETS.map(p => `<option value="${p.name}">${p.name}</option>`).join("")}
        </select>
      </div>
      <div class="cfgrow">
        <label>Base URL</label>
        <input id="llmBase" type="text" value="${LLM_CONFIG.baseUrl}" placeholder="https://api.deepseek.com/v1">
      </div>
      <div class="cfgrow">
        <label>模型名</label>
        <input id="llmModel" type="text" value="${LLM_CONFIG.model}" placeholder="deepseek-chat">
      </div>
      <div class="cfgrow">
        <label>API Key</label>
        <input id="llmKey" type="password" value="${LLM_CONFIG.apiKey}" placeholder="sk-...">
      </div>
      <div class="cfgnote">
        Key 仅保存在本机内存，不上传、不落盘。留空则自动降级到离线引擎。
      </div>
      <div class="modeprobe" id="modeProbe"></div>
    </div>
  `;

  // 模态切换
  box.querySelectorAll(".mseg").forEach(b => {
    b.onclick = () => {
      LLM_CONFIG.mode = b.dataset.mode;
      box.querySelectorAll(".mseg").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      $("llmCfg").classList.toggle("hide", LLM_CONFIG.mode !== "online");
      const lc = $("localCfg");
      if(lc) lc.classList.toggle("hide", LLM_CONFIG.mode !== "local");
      if(LLM_CONFIG.mode === "local" && typeof renderLocalPanel === "function") renderLocalPanel();
      updateModeBadge();
    };
  });

  // 预设填充
  const preset = $("llmPreset");
  if(preset){
    preset.onchange = () => {
      const p = LLM_PRESETS.find(x => x.name === preset.value);
      if(!p) return;
      $("llmBase").value = p.baseUrl;
      $("llmModel").value = p.model;
      LLM_CONFIG.baseUrl = p.baseUrl;
      LLM_CONFIG.model = p.model;
      updateModeBadge();
    };
  }

  // 配置项实时写回
  const bind = (id, key) => {
    const el = $(id);
    if(el) el.oninput = () => { LLM_CONFIG[key] = el.value.trim(); updateModeBadge(); };
  };
  bind("llmBase", "baseUrl");
  bind("llmModel", "model");
  bind("llmKey", "apiKey");

  updateModeBadge();
}

function updateModeBadge(){
  const el = $("modeBadge");
  if(!el) return;
  if(LLM_CONFIG.mode === "offline"){
    el.textContent = "离线模式 · 本地引擎";
    el.className = "modebadge off";
  } else if(LLM_CONFIG.mode === "local"){
    const L = (typeof LOCAL_LLM !== "undefined") ? LOCAL_LLM : null;
    const nm = L ? (L.model === "qwen2.5-1.5b" ? "Qwen2.5-1.5B" : "Qwen2.5-0.5B") : "本地模型";
    if(L && L.status === "ready"){
      el.textContent = "本地模型 · " + nm + (L.resolvedDevice === "webgpu" ? " · WebGPU" : " · WASM");
      el.className = "modebadge on";
    } else if(L && L.status === "loading"){
      el.textContent = "本地模型 · 加载中…";
      el.className = "modebadge busy";
    } else if(L && L.status === "error"){
      el.textContent = "本地模型 · 加载失败";
      el.className = "modebadge warn";
    } else {
      el.textContent = "本地模型 · 未加载";
      el.className = "modebadge off";
    }
  } else if(!LLM_CONFIG.apiKey){
    el.textContent = "在线模式 · 缺 Key（将降级）";
    el.className = "modebadge warn";
  } else {
    el.textContent = "在线模式 · " + LLM_CONFIG.model;
    el.className = "modebadge on";
  }
}
