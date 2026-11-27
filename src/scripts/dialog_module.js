/* ============================================================
   对话编排层（Dialog Orchestration）
   ------------------------------------------------------------
   这一层解决两件事：

   ① 意图识别要准
      · 先抽槽位（时段 / 任务 / 指标 / 调整动作），再判意图
      · 一句话里有多个意图时，业务优先级决定主意图：
        谈计划 → 计划；问指标 → 指标；主诉说累 → 交判定内核
      · 置信度不足时**定向追问**，不拿通用话术糊过去

   ② 回答要突出重点
      · 统一用 ansHtml：一行结论 + 最多 3 条要点 + 折叠的细节
      · 判定结论只是一个小标签，不再占据回答的视觉主体

   判定内核（judge）仍然是安全底线：这里任何回答都不能推翻
   "疲劳=高 → 不督促"这条硬规则，计划类回答受它约束（上限 1 小时）。
   ============================================================ */

/* ---------- 多轮上下文 ---------- */
const DLG = {
  topic: null,       // 上一个主题
  lastQ: "",
  lastAnswer: "",
  lastVerdict: null,
  lastMetric: null,  // 上一个被问的指标键
  turn: 0
};
function dlgReset(){ DLG.topic = null; DLG.lastQ = ""; DLG.lastAnswer = ""; DLG.lastMetric = null; DLG.turn = 0; }

/* 问句特征 */
const QMARK = /(多少|几|吗|呢|怎么样|如何|数值|指数|是多少|多少分|看看|查一下|高不高|低不低|大不大|正不正常|好不好|怎样)/;
/* 表达（主诉）特征 */
const COMPLAINT = /(我好累|好累|累了|撑不住|学不动|不想学|难受|烦|焦虑|紧张|困了|顶不住|坚持不住|没状态|效率低)/;

/* ---------- 排版：结论先行 ---------- */
function ansHtml(head, points, foot, more){
  let h = `<p class="ahead">${head}</p>`;
  if (points && points.length) {
    h += `<ul class="apoint">${points.map(x => `<li>${x}</li>`).join("")}</ul>`;
  }
  if (foot) h += `<p class="afoot">${foot}</p>`;
  if (more) {
    h += `<details class="amore"><summary>▸ ${more.title || "展开细节"}</summary>`
       + `<div class="abody">${more.body}</div></details>`;
  }
  return h;
}

function lvText(lv){ return lv === "高" ? "偏高" : lv === "低" ? "偏低" : "居中"; }
function bar(pct, cls){
  const w = Math.max(2, Math.min(100, Number(pct) || 0));
  return `<div class="dlgbar"><i class="${cls || "bg-purple"}" style="width:${w}%"></i><span>${pct}%</span></div>`;
}

/* ---------- 从档案组装常用的「状态摘要」 ---------- */
function statusTable(r){
  const t = r.语义标签, m = r.厂商指标, n = r.原生指标 || {};
  return `<table>
    <thead><tr><th>维度</th><th>你的数值</th><th>等级</th><th>判读</th></tr></thead>
    <tbody>
      <tr><td>疲劳度</td><td><b>${m.疲劳度}%</b></td><td>${t.疲劳等级}</td><td>${t.疲劳等级 === "高" ? "需优先恢复" : t.疲劳等级 === "低" ? "状态饱满" : "轻度疲劳"}</td></tr>
      <tr><td>专注潜能</td><td><b>${m.专注潜能}%</b></td><td>${t.专注等级}</td><td>${t.专注等级 === "高" ? "可投入高强度任务" : t.专注等级 === "低" ? "建议先激活" : "适中"}</td></tr>
      <tr><td>压力指数</td><td><b>${m.压力指数}%</b></td><td>${t.压力等级}</td><td>${t.压力等级 === "高" ? "情绪负荷偏重" : t.压力等级 === "低" ? "情绪松弛" : "尚可"}</td></tr>
      ${n.脑力指数 !== undefined ? `<tr><td>脑力指数</td><td><b>${n.脑力指数}</b></td><td>${n.脑力指数 >= 79 ? "正常" : "一般"}</td><td>报告参考值：正常 ≥79</td></tr>` : ""}
      ${n.脑区均衡度 !== undefined ? `<tr><td>脑区均衡度</td><td><b>${n.脑区均衡度}</b></td><td>${n.脑区均衡度 >= 5 ? "偏低" : "良好"}</td><td>数值越小越均衡</td></tr>` : ""}
    </tbody></table>`;
}

function subjectLine(r){
  const nm = r.姓名 ? `${r.姓名}（${r.档案编号}）` : r.档案编号;
  return `<p>${nm} · ${r.性别 || "—"} · 采集于 <b>${r.采集日期} ${r.采集时段}</b>。</p>`;
}

/* ---------- 槽位抽取：先看这句话里有什么，再看它想干什么 ---------- */
const SLOT = {
  planWord:  /(计划|安排|作息|时间表|日程|规划|进度表|排一下|排个|怎么排)/,
  planRefer: /(我的(学习)?计划|这个计划|那份计划|原计划|刚才(那个|说的)|你(给|排)的)/,
  adjust:    /(调整|改一?下|改成|改到|优化|重排|缩短|砍掉|去掉|删掉|太长|太多|少一点|提前|推后|挪|换到|加.*休息|先做|先写|先背|放前面|提到前面|结束|合理吗|行不行)/,
  askOk:     /(合理|行不行|怎么样|好不好|对吗|有问题|靠谱)/,
  task:      /(数学|高数|线代|概率|微积分|统计|物理|化学|电路|力学|专业课|论文|写作|作文|报告|综述|编程|代码|算法|刷题|英语|听力|文献|阅读|翻译|单词|词汇|背诵|记忆|默写|背书|抄写|整理|归档|笔记|复习|预习|复盘|总结|回顾|做题|卷子|练习|习题|测验)/,
  metric:    /(疲劳|专注|压力|脑力指数|均衡|频段|特质|脑区|指标)/,
  state:     /(学不动|好累|累了|撑不住|不想学|没状态|效率低|焦虑|烦躁|压力大)/,
  time:      /(\d{1,2}\s*[:：点]|上午|下午|晚上|今晚|早上|早晨)/
};

function analyzeSlots(t, r){
  const s = {
    planWord: SLOT.planWord.test(t),
    planRefer: SLOT.planRefer.test(t),
    adjust: SLOT.adjust.test(t),
    askOk: SLOT.askOk.test(t),
    task: SLOT.task.test(t),
    metric: SLOT.metric.test(t),
    state: SLOT.state.test(t),
    time: SLOT.time.test(t)
  };

  // 计划意图的三种来源：
  //   ① 明说"计划/安排"   ② 指代"我的计划"   ③ 已有计划上下文 + 短句调整
  s.planIntent = s.planWord || s.planRefer;
  if (!s.planIntent && s.adjust) {
    let hasCtx = false;
    try { hasCtx = typeof planCtxGet === "function" && !!planCtxGet().plan; } catch (e) {}
    if (hasCtx && t.length <= 18) s.planIntent = true;
  }
  return s;
}

/* ---------- 处理器表（顺序即优先级） ---------- */
const DLG_RULES = [

  /* ===== 元信息 ===== */
  {
    id: "greet", topic: "寒暄", verdict: "寒暄",
    test: t => /^(你好|您好|hi|hello|嗨|哈喽|在吗|早上好|下午好|晚上好)/i.test(t),
    reply: (t, r) => ({ text: ansHtml(
      `你好。现在手上是 <em>${r.姓名 || r.档案编号}</em> 这份档案。`,
      [
        "<b>问状态</b>　我现在状态怎么样",
        "<b>问指标</b>　我的疲劳度是多少 / 专注潜能高不高",
        "<b>聊计划</b>　帮我看看今晚 19 点到 22 点写数学这份计划行不行"
      ],
      "这三类我能直接答，而且答案只来自你的数据。") })
  },
  {
    id: "who", topic: "元信息", verdict: "寒暄",
    test: t => /(你是谁|你叫什么|自我介绍|介绍一下你|你是什么|你的名字)/.test(t),
    reply: () => ({ text: ansHtml(
      "我是<em>脑力画像 · 效能干预助手</em>，只做一件事：判断你现在该不该继续学。",
      [
        "<b>不凭感觉</b>　先读你的档案，映射成语义等级，再走固定顺序的规则表",
        "<b>可复核</b>　每一步都能展开给你看，结论错了能被发现",
        "<b>有边界</b>　天气、新闻、写代码这类我答不好，也不编"
      ]) })
  },
  {
    id: "can", topic: "元信息", verdict: "寒暄",
    test: t => /(你能做什么|你会什么|能干什么|有什么功能|怎么用|能帮我做|功能有|介绍下功能)/.test(t),
    reply: () => ({ text: ansHtml(
      "三类事：判状态、答指标、排计划。",
      [
        "<b>判状态</b>　你说「学不动了」，我结合客观指标判断是真累还是假累",
        "<b>答指标</b>　档案里任何数值、频段、脑区字段都能查",
        "<b>排计划</b>　把你说的时段和任务排一版，再逐条说明为什么这么排"
      ],
      "三件不做：高危疲劳时督促你、编造档案里没有的数据、假装能答通用常识。") })
  },
  {
    id: "thanks", topic: "寒暄", verdict: "寒暄",
    test: t => /^(谢谢|多谢|感谢|辛苦了|好的|收到|明白了|thx|thanks)/i.test(t) && t.length <= 10,
    reply: () => ({ text: `<p>不客气。要调计划或看指标，随时说一句就行。</p>` })
  },
  {
    id: "bye", topic: "寒暄", verdict: "寒暄",
    test: t => /^(再见|拜拜|bye|下次见|先这样)/i.test(t),
    reply: () => ({ text: `<p>好，随时回来。真的累的时候，别硬撑。</p>` })
  },

  /* ===== 指标查询 ===== */
  {
    id: "status.all", topic: "综合状态", verdict: "状态报告",
    test: t => /(我现在|我的状态|看看我|我的情况|状态怎么样|状态如何|整体状态|我的画像|我的报告|状态好不)/.test(t),
    reply: (t, r) => {
      const t2 = r.语义标签, m = r.厂商指标, n = r.原生指标 || {};
      const tip = t2.疲劳等级 === "高"
        ? "疲劳在高位，我只会建议你休息，不会催你学。"
        : t2.专注等级 === "高" && t2.疲劳等级 !== "高"
          ? "这个组合下，如果你说累，多半是假性疲劳——可以学，但要控制单段时长。"
          : "三个维度都不极端，按常规节奏安排就行。";
      const nativeRows = [
        n.脑力指数 !== undefined ? `<li>脑力指数 <b>${n.脑力指数}</b>（报告参考：正常 ≥79）</li>` : "",
        n.脑区均衡度 !== undefined ? `<li>脑区均衡度 <b>${n.脑区均衡度}</b>（越小越均衡）</li>` : "",
        n.优势脑区 ? `<li>优势脑区 <b>${n.优势脑区}</b> · 弱势脑区 <b>${n.弱势脑区}</b></li>` : "",
        `<li>神经特质 <b>${t2.神经特质}</b>（决定高效时段）</li>`
      ].filter(Boolean).join("");

      return { text: ansHtml(
        `疲劳 <em>${m.疲劳度}%</em> · 专注 <em>${m.专注潜能}%</em> · 压力 <em>${m.压力指数}%</em>`,
        [
          `<b>疲劳 ${t2.疲劳等级}</b>　${t2.疲劳等级 === "高" ? "已越过高危线，优先恢复" : t2.疲劳等级 === "低" ? "能量充足" : "轻度疲劳，短休可继续"}`,
          `<b>专注 ${t2.专注等级}</b>　${t2.专注等级 === "高" ? "认知资源充足，可上强度" : t2.专注等级 === "低" ? "先热身再上难度" : "适合常规强度"}`,
          `<b>压力 ${t2.压力等级}</b>　${t2.压力等级 === "高" ? "负荷偏重，把任务切小" : t2.压力等级 === "低" ? "情绪松弛" : "正常水平"}`
        ],
        tip,
        { title: "看四项数据的判定口径与报告原生字段",
          body: statusTable(r) + `<ul class="apoint">${nativeRows}</ul>` })
      };
    }
  },
  {
    id: "metric.fatigue", topic: "疲劳度", verdict: "指标解读",
    test: t => /(疲劳|累不累|困不困|疲乏)/.test(t) && QMARK.test(t) && !COMPLAINT.test(t),
    reply: (t, r) => {
      const m = r.厂商指标, lv = r.语义标签.疲劳等级, n = r.原生指标 || {};
      return { text:
        ansHtml(`疲劳度 <em>${m.疲劳度}%</em> · 等级 ${lv}`,
          [
            `<b>怎么判的</b>　≥65% 为高、&lt;40% 为低，你现在是${lvText(lv)}`,
            `<b>意味着什么</b>　${lv === "高" ? "这个数值下我只会建议休息，不会说「再坚持一下」" : lv === "低" ? "能量够，此刻不想学多半是任务枯燥，不是真疲劳" : "轻度疲劳，短休 10 分钟可以继续"}`
          ],
          n.脑疲劳度 ? `报告里对应「脑疲劳度：${n.脑疲劳度}」。` : "",
          { title: "看数值条与口径", body: bar(m.疲劳度, "bg-red") + `<p class="afoot">量表口径 0–100，越高越疲劳。报告原生字段为等级制，经映射后进入判定。</p>` })
      };
    }
  },
  {
    id: "metric.focus", topic: "专注潜能", verdict: "指标解读",
    test: t => /(专注|注意力|集中|投入度)/.test(t) && !/提高|提升|改善|怎么/.test(t),
    reply: (t, r) => {
      const m = r.厂商指标, lv = r.语义标签.专注等级;
      return { text:
        ansHtml(`专注潜能 <em>${m.专注潜能}%</em> · 等级 ${lv}`,
          [
            "<b>方向相反</b>　越高越好，≥75% 算高、&lt;50% 算低",
            `<b>意味着什么</b>　${lv === "高" ? "专注在高位——这是判「假性疲劳」的关键前提：主观说累，认知资源其实充足" : lv === "低" ? "硬上强度效率不高，先用低门槛任务热身 10 分钟" : "中等，适合常规强度任务"}`
          ],
          "",
          { title: "看数值条", body: bar(m.专注潜能, "bg-teal") })
      };
    }
  },
  {
    id: "metric.stress", topic: "压力指数", verdict: "指标解读",
    test: t => /(压力|情绪|焦虑|紧张|烦躁)/.test(t) && !COMPLAINT.test(t),
    reply: (t, r) => {
      const m = r.厂商指标, lv = r.语义标签.压力等级, n = r.原生指标 || {};
      return { text:
        ansHtml(`压力指数 <em>${m.压力指数}%</em> · 等级 ${lv}`,
          [
            "<b>怎么判的</b>　≥65% 为高、&lt;40% 为低",
            `<b>意味着什么</b>　${lv === "高" ? "压力会拉低有效专注，把任务切小、降低单次负荷" : lv === "低" ? "情绪负荷轻，是啃硬骨头的时候" : "正常学习状态"}`
          ],
          n.情绪状态 ? `报告里对应「情绪状态：${n.情绪状态}」。` : "",
          { title: "看数值条", body: bar(m.压力指数, "bg-amber") })
      };
    }
  },
  {
    id: "metric.iq", topic: "脑力指数", verdict: "指标解读",
    test: t => /(脑力指数|脑力值|脑力分)/.test(t),
    reply: (t, r) => {
      const n = r.原生指标 || {};
      if (n.脑力指数 === undefined)
        return { text: `<p>当前这份档案没有报告原生字段，所以没有脑力指数。切到内置的真实档案可以看到。</p>` };
      const ok = n.脑力指数 >= 79;
      return { text: ansHtml(
        `脑力指数 <em>${n.脑力指数}</em> · ${ok ? "落在正常区间" : "落在一般区间"}`,
        [
          "<b>参考线</b>　报告给出的正常区间是 ≥79",
          "<b>它是什么</b>　整体脑功能综合水平，不是单项能力；系统把它映射成「专注潜能」，因为都是越高越好",
          ok ? "<b>当前</b>　整体水平良好" : "<b>当前</b>　指数偏低时报告建议关注弱项脑区，但这是提示不是诊断"
        ]) };
    }
  },
  {
    id: "metric.balance", topic: "脑区均衡", verdict: "指标解读",
    test: t => /(均衡|脑区|优势脑|弱势脑|哪个区|脑功能)/.test(t),
    reply: (t, r) => {
      const n = r.原生指标 || {};
      const rg = n.脑区分值 || {};
      const keys = Object.keys(rg);
      if (!keys.length) return { text: `<p>当前档案没有报告原生字段，看不到脑区分值。</p>` };
      const mx = Math.max(...keys.map(k => rg[k]));
      const rows = keys.map(k => `<tr><td>${k}</td><td><b>${rg[k]}</b></td><td>${rg[k] === mx ? "最高" : ""}</td></tr>`).join("");
      return { text: ansHtml(
        `脑区均衡度 <em>${n.脑区均衡度}</em> · 数值越小越均衡`,
        [
          `<b>优势脑区</b>　${n.优势脑区 || "—"}`,
          `<b>弱势脑区</b>　${n.弱势脑区 || "—"}`,
          "<b>怎么读</b>　均衡度是 6 个分值的离散程度，差距越明显数值越大"
        ],
        "它只说明分布形态，不说明好坏——强弱分明也可能意味着某方面特别强。",
        { title: "看 6 个脑区分值", body: `<table><thead><tr><th>脑区</th><th>分值</th><th></th></tr></thead><tbody>${rows}</tbody></table>` })
      };
    }
  },
  {
    id: "metric.band", topic: "频段", verdict: "指标解读",
    test: t => /(频段|脑波|alpha|beta|theta|delta|α|β|θ|δ)/i.test(t),
    reply: (t, r) => {
      const b = r.实测频段 || r.厂商指标;
      const keys = [["Delta", "0.5–4 Hz", "深睡、无意识；清醒时通常很低"], ["Theta", "4–8 Hz", "浅睡、冥想；过高常伴困倦走神"],
                    ["Alpha", "8–13 Hz", "放松而清醒；不紧张也没用力"], ["Beta", "13–30 Hz", "专注思考、逻辑推理"]];
      const rows = keys.map(([k, fr, desc]) =>
        `<tr><td><b>${k}</b></td><td>${fr}</td><td><b>${b[k] !== undefined ? b[k] : "—"}%</b></td><td>${desc}</td></tr>`).join("");
      return { text: ansHtml(
        `实测频段：Beta <em>${b.Beta !== undefined ? b.Beta + "%" : "—"}</em> · Alpha ${b.Alpha !== undefined ? b.Alpha + "%" : "—"} · Theta ${b.Theta !== undefined ? b.Theta + "%" : "—"}`,
        [
          `<b>神经特质</b>　判定为 ${r.语义标签.神经特质}（取相对其他人最突出的一项）`,
          "<b>怎么算的</b>　原始信号去均值 → 汉宁窗 → DFT → 四频段相对功率",
          "<b>为什么 Delta 偏高</b>　这批导出未做高通滤波，低频残留属正常，不参与判定"
        ],
        "",
        { title: "看四频段明细", body: `<table><thead><tr><th>频段</th><th>频率</th><th>实测占比</th><th>典型关联</th></tr></thead><tbody>${rows}</tbody></table>` })
      };
    }
  },
  {
    id: "metric.trait", topic: "神经特质", verdict: "指标解读",
    test: t => /(我是什么型|什么类型|神经特质|特质是|哪一型)/.test(t),
    reply: (t, r) => {
      const tr = r.语义标签.神经特质;
      const desc = {
        "Beta主导型": "擅长逻辑密集型任务，但持续高强度容易累积疲劳，需要更规律的间歇。高效窗口偏上午。",
        "Alpha主导型": "放松状态下效率不错，适合需要稳定输出的长时段任务。上午到下午初段最稳。",
        "Theta主导型": "创造力与联想能力强，但要留意困倦信号的干扰。下午到晚间状态更好。",
        "均衡型": "各频段势均力敌，任务适应面较广，时段差异不极端。"
      }[tr] || "";
      return { text: ansHtml(
        `你的神经特质是 <em>${tr}</em>`,
        [
          `<b>特点</b>　${desc}`,
          "<b>怎么来的</b>　实测频段里相对其他被试最突出的一项，不是比绝对值",
          "<b>影响什么</b>　决定我给你排计划时的时段系数"
        ],
        "想知道具体数值，问「我的频段分布」。") };
    }
  },
  {
    id: "metric.raw", topic: "采集信息", verdict: "指标解读",
    test: t => /(采样率|通道|多少段|多长时间|多久|什么时候测|几号测|采集|原始数据|原始信号)/.test(t),
    reply: (t, r) => {
      const p = r.原始数据指针 || {};
      return { text: ansHtml(
        `来源：${r.采集日期 || "—"} ${r.采集时段 || ""} · ${(p.点位 || []).length} 通道`,
        [
          `<b>原始文件</b>　${p.文件 || "—"}`,
          `<b>采样</b>　${p.采样率 || "—"}${p.段数 ? " · 共 " + p.段数 + " 段" : ""}${p.时长 ? " · 总时长 " + p.时长 : ""}`,
          "<b>进不进推理</b>　原始十六进制不进入推理上下文，只作溯源凭证"
        ],
        subjectLine(r).replace(/<\/?p>/g, "")) };
    }
  },

  /* ===== 知识问答 ===== */
  {
    id: "know.fakefatigue", topic: "假性疲劳", verdict: "知识解答",
    test: t => /(假性疲劳|假累|真累|真的累|怎么区分|区别在哪|什么是假性)/.test(t),
    reply: () => ({ text: ansHtml(
      "假性疲劳 = <em>主观强烈想停，但客观上大脑没耗竭</em>",
      [
        "<b>判据是交叉验证</b>　不是问你有多累，而是把「主观表达」和「客观疲劳/专注」放在一起看",
        "<b>三类结果</b>　疲劳不高 + 专注高 → 假性（可督促）；疲劳高 → 真性（强制休息）；两项都不极端 → 中性（不下强结论）",
        "<b>为什么重要</b>　把真累当假累会硬撑到崩塌；把假累当真累会累积成「我效率就是低」的自我否定"
      ],
      "",
      { title: "看三类判定对照表", body: `<table><thead><tr><th>主观表达</th><th>客观疲劳</th><th>客观专注</th><th>判定</th></tr></thead>
        <tbody>
          <tr><td>学不动了</td><td>低 / 中</td><td><b>高</b></td><td><b>假性疲劳</b> → 可以督促</td></tr>
          <tr><td>学不动了</td><td><b>高</b></td><td>任意</td><td><b>真性疲劳</b> → 强制休息</td></tr>
          <tr><td>学不动了</td><td>低 / 中</td><td>低 / 中</td><td>中性 → 不下强结论</td></tr>
        </tbody></table>` })
    }) },
  {
    id: "know.threshold", topic: "判定依据", verdict: "知识解答",
    test: t => /(阈值|标准|怎么算|怎么判断|判断依据|凭什么|依据是|规则是|什么逻辑)/.test(t),
    reply: (t, r) => ({ text: ansHtml(
      "判断分两步：先把数值归成等级，再走规则表。",
      [
        "<b>第一步 · 归类</b>　疲劳 &lt;40 / 40–65 / ≥65，专注 &lt;50 / 50–75 / ≥75，压力同疲劳",
        "<b>第二步 · 规则</b>　A 疲劳高→真性疲劳（禁督促，永远排最前）；B 疲劳不高且专注高→假性疲劳；C 连续 3 次→熔断；D 你关了督促→只告知；E 档案缺失→先追问",
        `<b>你现在</b>　疲劳 ${r.语义标签.疲劳等级} · 专注 ${r.语义标签.专注等级} · 压力 ${r.语义标签.压力等级}`
      ],
      "命中即停：A 在最前，所以任何时候都不会出现「高疲劳还被督促」的回答。",
      { title: "看完整阈值表", body: `<table><thead><tr><th>维度</th><th>低</th><th>中</th><th>高</th></tr></thead><tbody>
        <tr><td>疲劳度</td><td>&lt;40%</td><td>40–65%</td><td>≥65%</td></tr>
        <tr><td>专注潜能</td><td>&lt;50%</td><td>50–75%</td><td>≥75%</td></tr>
        <tr><td>压力指数</td><td>&lt;40%</td><td>40–65%</td><td>≥65%</td></tr>
      </tbody></table>` })
    }) },
  {
    id: "know.safety", topic: "安全设计", verdict: "知识解答",
    test: t => /(会逼我|督促|熔断|安全|强制|让我休息|不让我学|控制我)/.test(t),
    reply: () => ({ text: ansHtml(
      "防「逼人学习」是架构级的，不是提示词里的建议。",
      [
        "<b>强制熔断</b>　疲劳等级为高时，硬规则禁止任何督促内容，不可绕过",
        "<b>计次熔断</b>　连续 3 次判为假性疲劳后自动转休息建议，避免持续施压",
        "<b>用户主权</b>　你可随时关掉督促，关了之后只告知状态、不做任何软性施压"
      ],
      "这三条在程序逻辑层拦截，「测试面板」有对应回归用例，24 种组合已穷举。") })
  },
  {
    id: "know.privacy", topic: "隐私", verdict: "知识解答",
    test: t => /(隐私|上传|存哪|存在哪|存到哪|保存|泄露|云端|联网|服务器|本地存|数据.*哪)/.test(t),
    reply: () => ({ text: ansHtml(
      "数据和判断<em>全在你这台机器上</em>。",
      [
        "<b>零外链</b>　单文件网页，断网照常运行，正常对话不产生任何网络请求",
        "<b>加密落盘</b>　密码经 PBKDF2 派生密钥，档案以 AES-GCM 密文写进 IndexedDB；本机只存盐值与校验值",
        "<b>账号隔离</b>　换个人登录只看得到自己的档案，密钥由各自密码派生，管理员也解不开别人的"
      ],
      "原始脑电信号不进入推理上下文，只作本地溯源凭证。若填了在线模型 Key，那条路径才会联网，Key 不写盘。") })
  },
  {
    id: "know.accuracy", topic: "可靠性", verdict: "知识解答",
    test: t => /(准吗|可靠|准确|诊断|医疗|医院|算不算病|科学依据)/.test(t),
    reply: () => ({ text: ansHtml(
      "不说「诊断准确」——那不是它该做的事。准确的表述是：<em>有明确依据、可复核</em>。",
      [
        "<b>依据两处</b>　厂商报告的原生字段 + 从原始信号实测的频段占比",
        "<b>可复核</b>　每次判定都展开推理链路（意图 → 档案 → 比对 → 规则），错了能被看见",
        "<b>边界</b>　输出是学习效率参考，不构成医疗建议"
      ],
      "阈值全部公开在知识库与状态趋势页，任何人都能自己算一遍。") })
  },
  {
    id: "know.explain", topic: "指标释义", verdict: "知识解答",
    test: t => /(是什么意思|代表什么|怎么看|解释一下|含义)/.test(t),
    reply: (t, r) => {
      if (/(均衡|脑区)/.test(t)) return DLG_RULES.find(x => x.id === "metric.balance").reply(t, r);
      if (/(脑力指数|脑力)/.test(t)) return DLG_RULES.find(x => x.id === "metric.iq").reply(t, r);
      if (/(频段|alpha|beta|theta|delta)/i.test(t)) return DLG_RULES.find(x => x.id === "metric.band").reply(t, r);
      if (/(疲劳)/.test(t)) return DLG_RULES.find(x => x.id === "metric.fatigue").reply(t + "多少", r);
      return { text: ansHtml("你想问哪个指标？",
        ["疲劳度 / 专注潜能 / 压力指数", "脑力指数 / 脑区均衡度", "频段占比 / 神经特质"],
        "直接说名字就行。") };
    }
  },

  /* ===== 行动建议 ===== */
  {
    id: "advice.when", topic: "学习时段", verdict: "计划建议",
    test: t => /(几点|什么时候|最佳时段|什么时间|适合.*学|时间安排|作息|黄金时段)/.test(t),
    reply: (t, r) => {
      const tr = r.语义标签.神经特质;
      const plan = {
        "Beta主导型": [["上午 08:30–11:00", "高难度", "数学推导 / 编程 / 论文写作"], ["下午 14:00–16:00", "中等", "英语阅读 / 文献整理"], ["晚间 19:00–21:00", "机械", "抄写 / 背诵 / 错题归档"]],
        "Alpha主导型": [["上午 09:00–11:30", "创造性", "构思 / 设计 / 写作"], ["下午 15:00–17:00", "难度", "数学 / 专业课"], ["晚间 19:30–21:00", "轻量", "当日整理 / 明日预习"]],
        "Theta主导型": [["上午 10:00–12:00", "深度", "沉浸式阅读 / 推导"], ["下午 16:00–18:00", "产出", "写作 / 编程"], ["晚间 20:00–22:00", "记忆", "背诵 / 错题回顾"]],
        "均衡型": [["上午 09:00–11:00", "高优先", "最难的科目"], ["下午 14:30–16:30", "中等", "练习 / 整理"], ["晚间 19:30–20:30", "机械", "抄写 / 归档"]]
      }[tr] || [];
      const top = plan[0] ? plan[0][0] : "上午";
      const warn = r.语义标签.疲劳等级 === "高"
        ? `疲劳 ${r.厂商指标.疲劳度}% 在高位，这份安排今天先不执行。` : "";
      return { text: ansHtml(
        `你的高效窗口：<em>${top}</em>`,
        [
          `<b>为什么</b>　你是 ${tr}，该时段的适配系数最高`,
          "<b>怎么用</b>　把最吃力的任务放第一个窗口，机械活留给晚间",
          "<b>要具体排期</b>　告诉我时段和任务（例：今晚 19 点到 21 点半写数学和英语），我排一版给你"
        ],
        warn,
        { title: "看三个时段的完整安排", body: `<table><thead><tr><th>时段</th><th>强度</th><th>建议内容</th></tr></thead><tbody>${plan.map(s => `<tr><td>${s[0]}</td><td>${s[1]}</td><td>${s[2]}</td></tr>`).join("")}</tbody></table>` })
      };
    }
  },
  {
    id: "advice.improve", topic: "提升建议", verdict: "计划建议",
    test: t => /(提高|提升|改善|变好|怎么办|有什么办法|建议我|怎么才能)/.test(t),
    reply: (t, r) => {
      const wk = (r.原生指标 || {}).弱势脑区;
      const items = [];
      if (r.语义标签.疲劳等级 === "高") items.push("<b>先恢复</b>　离开屏幕 20 分钟，今天不做强度任务");
      if (r.语义标签.专注等级 !== "高") items.push("<b>先热身</b>　10 分钟低门槛任务把注意力拉起来，再上难度");
      if (r.语义标签.压力等级 === "高") items.push("<b>切小任务</b>　拆成 15 分钟一段，降低单次负荷");
      if (wk) items.push(`<b>弱项脑区</b>　${wk} 相关能力可做针对性训练，报告里有对应建议`);
      items.push("<b>睡够</b>　记忆巩固发生在睡眠中，这是所有方法的前提");
      items.push("<b>规律间歇</b>　高强度段之间安排固定休息，比熬长段有效");
      return { text: ansHtml(
        "按你当前档案，先做这几件最见效的：",
        items.slice(0, 3),
        "要不要我直接把它排进今天的时段？说「帮我排个计划」就行。",
        { title: "看完整建议", body: `<ul class="apoint">${items.map(x => `<li>${x}</li>`).join("")}</ul>` }
      ) };
    }
  },

  /* ===== 追问承接 ===== */
  {
    id: "follow.why", topic: "追问", verdict: "知识解答",
    test: t => /^(为什么|为啥|凭什么|依据呢|原因呢|怎么说)/.test(t),
    reply: () => ({ text: ansHtml(
      "刚才那个结论走的是固定四步，不是随口说的。",
      [
        "<b>① 意图识别</b>　你这句话属于哪一类",
        "<b>② 档案召回</b>　取你当前的语义等级",
        "<b>③ 规则比对</b>　A→E 顺序，命中即停",
        "<b>④ 输出约束</b>　先给结论，再给可执行动作"
      ],
      "每一步都能展开。想深挖某一步，问「阈值是多少」或「规则表长什么样」。") })
  },
  {
    id: "follow.more", topic: "追问", verdict: "状态报告",
    test: t => /(还有呢|具体点|详细|展开|然后呢|多说|接着说)/.test(t),
    reply: (t, r) => {
      const n = r.原生指标 || {};
      const extra = [];
      if (n.优势脑区) extra.push(`优势脑区 <b>${n.优势脑区}</b> · 弱势脑区 <b>${n.弱势脑区}</b>`);
      if (n.脑区均衡度 !== undefined) extra.push(`脑区均衡度 <b>${n.脑区均衡度}</b>（越小越均衡）`);
      if (n.脑力指数 !== undefined) extra.push(`脑力指数 <b>${n.脑力指数}</b>（正常 ≥79）`);
      const legend = n.图例结构 || {};
      const top = Object.entries(legend).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([k, v]) => `${k} ${v} 例`).join("、");
      return { text: ansHtml(
        "档案里更细的字段：",
        extra.length ? extra : ["这份档案没有报告原生字段"],
        top ? `脑象图结构占比最高的三类：${top}。` : "") };
    }
  },
  {
    id: "follow.that", topic: "追问", verdict: "状态报告",
    test: t => /^(那|嗯那|然后)/.test(t) && t.length <= 8,
    reply: () => ({ text: ansHtml(
      `你是想问「${DLG.lastMetric || "刚才那个指标"}」，还是要我接着说？`,
      ["想看整体 → 说「我现在状态怎么样」", "想知道怎么安排 → 说「帮我排个计划」"],
      "") })
  }
];

/* ---------- 兜底：有明显领域词但没认出具体主题 → 定向追问 ---------- */
function clarifyHtml(s){
  const pts = [];
  if (s.metric) pts.push("<b>问数值</b>　我的疲劳度是多少 / 专注潜能高不高");
  if (s.task || s.planWord) pts.push("<b>排计划</b>　帮我排个计划（告诉我时段和任务）");
  pts.push("<b>判状态</b>　学不动了（我会判断真累还是假累）");
  return ansHtml("这句我没认准你想问哪个方向。",
    pts.slice(0, 3),
    "说得再具体一点我就直接答，不猜。");
}

/* ---------- 统一收尾：写上下文 + 统一 steps ---------- */
function _dlgFinish(out, t, r){
  DLG.topic = out.topic || out._topic || null;
  DLG.lastQ = t;
  DLG.lastAnswer = out.text || "";
  if (out.topic && /度|潜能|指数|均衡|频段|特质/.test(out.topic)) DLG.lastMetric = out.topic;

  return {
    text: out.text,
    verdict: out.verdict || "对话回答",
    steps: out.steps || [
      { name: "意图识别", detail: `命中主题「${out.topic || "—"}」`, on: true },
      { name: "档案读取", detail: `${r.档案编号}${r.姓名 ? " · " + r.姓名 : ""}`, on: true },
      { name: "输出约束", detail: "先结论后要点，依据可展开", on: true }
    ],
    _rule: out._rule || ""
  };
}

/* ---------- 入口 ---------- */
function dialogAnswer(text, r){
  const t = (text || "").trim();
  DLG.turn++;

  const s = analyzeSlots(t, r);

  /* ① 计划通道优先：只要在谈计划，就必须答计划，不拿泛建议糊过去 */
  if (s.planIntent && typeof planChannel === "function") {
    let p = null;
    try { p = planChannel(t, r, s); } catch (e) { p = null; }
    if (p) return _dlgFinish(p, t, r);
  }

  /* ② 规则表（顺序即优先级） */
  for (const rule of DLG_RULES) {
    let hit = false;
    try { hit = rule.test(t, r); } catch (e) { hit = false; }
    if (!hit) continue;

    const out = rule.reply(t, r) || {};
    out.topic = rule.topic;
    out.verdict = rule.verdict;
    out._rule = rule.id;
    return _dlgFinish(out, t, r);
  }

  /* ③ 没命中但含领域词 → 定向追问，而不是通用兜底 */
  if (s.metric || s.task || s.planWord) {
    return _dlgFinish({
      text: clarifyHtml(s), verdict: "信息不足", _rule: "clarify", _topic: "澄清",
      steps: [
        { name: "意图识别", detail: "命中领域词但方向不明", on: true },
        { name: "追问策略", detail: "给三个可选方向，不猜", on: true }
      ]
    }, t, r);
  }

  return null;   // 未命中 → 交回判定内核
}

/* ---------- 兜底（未命中任何主题） ---------- */
function dialogFallback(text, r){
  return {
    text: ansHtml("这句我接不住了——我的范围很窄，只围绕你的脑电档案说话。",
      [
        "<b>判状态</b>　学不动了",
        "<b>问指标</b>　我的疲劳度是多少",
        "<b>排计划</b>　帮我排个计划",
        "<b>问依据</b>　脑区均衡度是什么意思"
      ],
      "如果你是想说「我不想学了」，直接把那句话说出来就行，那是我的主场。"),
    verdict: "闲聊",
    steps: [
      { name: "意图识别", detail: "未命中已知主题", on: true },
      { name: "能力边界", detail: "如实说明，不编造", on: true }
    ],
    _rule: "fallback"
  };
}

/* 能力边界：明确的通用常识请求，诚实拒答 */
const OFFTOPIC = /(天气|气温|新闻|股票|几点钟|现在时间|日期是|翻译|写代码|写诗|数学题|是谁|历史|推荐电影|算命)/;
function isOffTopic(text){ return OFFTOPIC.test(text || ""); }
