# -*- coding: utf-8 -*-
"""确保骨架里存在全部扩展视图（幂等）。

视图清单：
  对话演示 (demo) / 提示词工程 (prompt) / 数据导入 (import)
  状态趋势 (trend) / 测试面板 (test) / 主动巡检 (patrol)

供 rebuild_template.py 在生成骨架后调用，避免每次重建把视图冲掉。
只改 HTML/CSS，不涉及 script。
"""
import io, os

ROOT = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- 页签定义
# 顶栏一行排满：对话演示 / 数据管理 / 状态自评 / 状态趋势 / 主动巡检 / 工程细节。
# 「主动巡检」是页签，进去落在巡检总览，另外 4 个子页由页内子导航切换。
TAB_GROUPS = [
    ("", [
        ("demo",    "对话演示"),
        ("import",  "数据管理"),
        ("intake",  "状态自评"),
        ("trend",   "状态趋势"),
        ("patrol",  "主动巡检"),
    ]),
]

# 主动巡检的 4 个子页：有视图、能直达，但不单独占顶栏位置
PATROL_SUBS = [
    ("patrolCycle",   "巡检周期"),
    ("patrolRules",   "触发条件"),
    ("patrolScience", "科学依据"),
    ("patrolLog",     "巡检日志"),
]

# 工程细节：视图仍在 DOM 里（功能不删），但不占页签，收进右上角入口。
MORE_TABS = [
    ("prompt",  "提示词工程"),
    ("kb",      "知识库"),
    ("test",    "测试面板"),
]

# TABS 保留"全部可见视图"，供 switchView / 自检脚本使用
TABS = [t for _, g in TAB_GROUPS for t in g] + PATROL_SUBS + MORE_TABS


def _tabs_html():
    main = TAB_GROUPS[0][1]
    parts = []
    for v, n in main:
        parts.append('    <button class="tab%s" data-view="%s">%s</button>'
                     % (" active" if v == "demo" else "", v, n))
    parts.append('    <button class="tab more" id="moreBtn" aria-haspopup="true" '
                 'aria-expanded="false">工程细节 <span class="caret">&#9662;</span></button>')
    menu = "\n".join(
        '      <button class="moreitem" data-view="%s">%s</button>' % (v, n)
        for v, n in MORE_TABS)
    return ('  <div class="tabs" id="tabs">\n'
            + "\n".join(parts)
            + '\n    <div class="moremenu hide" id="moreMenu">\n'
            + menu + '\n    </div>\n  </div>\n')


def _views_html():
    """生成 5 个扩展视图容器（demo 视图原骨架里已有）。"""
    blocks = []

    # ---- 提示词工程 ----
    blocks.append('''
<div class="main promptview" id="viewPrompt">
  <div class="pcol">
    <div class="card">
      <h3><span class="layer">P1</span> 内置系统提示词（System Prompt）</h3>
      <p class="pnote">这是「提示词工程」评分的核心：模型启动时注入的角色、规则与输出约束。下方为代码中真实生效的文本。</p>
      <pre class="code" id="sysPromptText"></pre>
      <div class="statline" id="sysPromptStat"></div>
      <div id="designNotes"></div>
    </div>
    <div class="card">
      <h3><span class="layer">P2</span> 用户输入预处理规则</h3>
      <p class="pnote">输入在进入推理前会被清洗与归一化。这一步决定意图识别是否准确。</p>
      <div id="preprocList"></div>
    </div>
    <div class="card">
      <h3><span class="layer">P3</span> Few-Shot 少样本示例</h3>
      <p class="pnote">通过内置示例约束输出格式与语气，使同类问题的回答风格保持一致。</p>
      <div id="fewshotList"></div>
    </div>
  </div>
  <div class="pcol">
    <div class="card">
      <h3><span class="layer">P4</span> 输出约束策略</h3>
      <p class="pnote">强制模型遵守的格式与边界规则。</p>
      <div id="constraintList"></div>
    </div>
    <div class="card">
      <h3><span class="layer">P5</span> 提示词执行链路</h3>
      <p class="pnote">每次对话实际走过的提示词处理流程。点击下方按钮可实时观察。</p>
      <div class="pipeline" id="pipeline"></div>
      <button class="pbtn" id="runPipe">运行一次完整链路演示</button>
      <div class="piperesult" id="pipeResult"></div>
    </div>
    <div class="card">
      <h3><span class="layer">P6</span> 生成参数配置</h3>
      <p class="pnote">推理参数直接影响输出质量，以下为本系统的调优取值。</p>
      <div id="paramList"></div>
      <div id="modeBox" style="margin-top:16px"></div>
      <div id="localCfg" class="llmcfg hide"></div>
    </div>
  </div>
</div>
''')

    # ---- 状态自评 ----
    blocks.append('''
<div class="main xview" id="viewIntake">
  <div class="xhead">
    <h2>状态自评 · 无数据用户的冷启动通道</h2>
    <p>没有脑电设备？没关系。答 15 道题（<b>每次题目按规则动态生成</b>，每维度 5 题），推断出疲劳 / 专注 / 压力三个维度的等级，生成自评档案——它和设备采集的档案走完全同一条判定链路。</p>
  </div>
  <div class="xbody" id="intakeBody"></div>
</div>
''')

    # ---- 数据管理 ----
    blocks.append('''
<div class="main xview" id="viewImport">
  <div class="xhead">
    <h2>数据管理 · 建立你的档案</h2>
    <p>两条路：<b>没有数据就做问卷</b>，<b>有脑电数据就直接导入</b>。也可以叠加——先导入脑电，再补一份问卷把主观维度补齐。所有改动保存在本机浏览器，数据不出本机。</p>
  </div>
  <div class="xbody" id="importBody"></div>
</div>
''')

    # ---- 状态趋势 ----
    blocks.append('''
<div class="main xview" id="viewTrend">
  <div class="xhead">
    <h2>状态趋势 · 判定空间可视化</h2>
    <p>把「为什么这样判定」画出来：疲劳度 × 专注潜能 的二维象限，三色区域对应三种判定结果，任一输入必落入且仅落入一个区域。</p>
  </div>
  <div class="xbody" id="trendBody"></div>
</div>
''')

    # ---- 测试面板 ----
    blocks.append('''
<div class="main xview" id="viewTest">
  <div class="xhead">
    <h2>测试面板 · 可验证的正确性</h2>
    <p>覆盖全部判定分支与安全约束的回归用例。一键运行，逐条比对预期与实际——不是演示，是可验证。</p>
  </div>
  <div class="xbody" id="testBody"></div>
</div>
''')

    # ---- 主动巡检 · 5 个页面（同一功能，拆开讲） ----
    blocks.append('''
<div class="main xview" id="viewPatrol">
  <div class="xhead">
    <h2>主动巡检 · 巡检总览</h2>
    <p>系统不等用户开口，按周期主动感知状态、判断风险、推送干预。被动应答只是聊天机器人，主动干预才是智能体。这一页是开关与仪表盘。</p>
    <div class="psub"></div>
  </div>
  <div class="xbody" id="patrolBody"></div>
</div>
''')

    blocks.append('''
<div class="main xview" id="viewPatrolCycle">
  <div class="xhead">
    <h2>主动巡检 · 巡检周期</h2>
    <p>周期按<b>分钟</b>设定（1–60 分钟），更接近真实产品的节奏；演示时用倍速把等待折算成秒，但学习时长仍按分钟累加。设置改动立即生效，且与总览页的提示同源。</p>
    <div class="psub"></div>
  </div>
  <div class="xbody" id="patrolCycleBody"></div>
</div>
''')

    blocks.append('''
<div class="main xview" id="viewPatrolRules">
  <div class="xhead">
    <h2>主动巡检 · 触发条件</h2>
    <p>5 条规则的触发条件、当前档案是否命中、命中后做什么。规则之间互不排斥，一次巡检可能同时命中多条；命中也不等于一定推送，中间还有冷却。</p>
    <div class="psub"></div>
  </div>
  <div class="xbody" id="patrolRulesBody"></div>
</div>
''')

    blocks.append('''
<div class="main xview" id="viewPatrolScience">
  <div class="xhead">
    <h2>主动巡检 · 科学依据</h2>
    <p>每个阈值从哪来、文献支持到什么程度、我们在哪里做了工程妥协。标注了证据强度——<b>工程约定</b> 的部分就是工程约定，不假装成心理学结论。</p>
    <div class="psub"></div>
  </div>
  <div class="xbody" id="patrolScienceBody"></div>
</div>
''')

    blocks.append('''
<div class="main xview" id="viewPatrolLog">
  <div class="xhead">
    <h2>主动巡检 · 巡检日志</h2>
    <p>每次推送都留痕，可逐条删除或清空。日志是"它到底主动做了几次"的唯一凭证——没有日志的主动干预，无法自证发生过。</p>
    <div class="psub"></div>
  </div>
  <div class="xbody" id="patrolLogBody"></div>
</div>
''')

    # ---- 知识库 ----
    blocks.append('''
<div class="main xview" id="viewKb">
  <div class="xhead">
    <h2>知识库 · 方法论文档</h2>
    <p>系统的判断依据、指标释义与安全设计原则。全部内容离线内嵌，可现场查阅——评委问「凭什么这么判」，这里就是答案。</p>
  </div>
  <div class="xbody" id="kbBody"></div>
</div>
''')

    return "\n".join(blocks)


CSS_SENTINEL = "/* ==== EXT VIEW CSS v3 (view_patch) ==== */"


def _css():
    return CSS_SENTINEL + '''
/* ---------- 通用扩展视图 ---------- */
.xview{display:none;flex-direction:column;overflow:hidden}
.xview.show{display:flex}
.xhead{flex-shrink:0;padding:0 4px 14px}
.xhead h2{font-size:15px;font-weight:500;color:var(--ink);margin-bottom:5px}
.xhead p{font-size:12.5px;color:var(--ink3);line-height:1.65;max-width:900px}
.xbody{flex:1;overflow-y:auto;padding-right:4px}
.xbody::-webkit-scrollbar{width:6px}
.xbody::-webkit-scrollbar-thumb{background:var(--line2);border-radius:3px}
.xbody .card{margin-bottom:12px}
.xbody > .card:last-child{margin-bottom:0}

/* ---------- 页签 ---------- */
/* 6 项一行排满：对话演示 / 数据管理 / 状态自评 / 状态趋势 / 主动巡检 / 工程细节。
   不再用 margin-left:auto 把「工程细节」推到右边——那样它和前面 5 项脱节，
   看起来像两个东西。现在整组靠左相连，右侧留给状态徽章与账号。 */
.tabs{display:flex;gap:3px;margin-left:16px;flex-wrap:wrap}
.tab{
  padding:6px 12px;border-radius:8px;border:1px solid transparent;background:transparent;
  font-family:inherit;font-size:12.5px;color:var(--ink3);cursor:pointer;transition:all .15s;
  white-space:nowrap;
}
.tab:hover{color:var(--purple)}
.tab.active{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple);font-weight:500}
.tabs{position:relative}
.tab.more{background:transparent;border-color:transparent;
  color:var(--ink3);gap:4px}
.tab.more:hover{background:#fff;border-color:var(--line2);color:var(--ink2)}
.tab.more .caret{font-size:9px;opacity:.7}
.moremenu{position:absolute;top:calc(100% + 6px);right:0;z-index:60;min-width:150px;
  background:#fff;border:1px solid var(--line2);border-radius:10px;padding:5px;
  box-shadow:0 8px 24px rgba(0,0,0,.09);display:flex;flex-direction:column;gap:2px}
.moremenu.hide{display:none}
.moreitem{text-align:left;padding:7px 11px;border:none;background:transparent;border-radius:7px;
  font-size:12.5px;color:var(--ink2);cursor:pointer;font-family:inherit}
.moreitem:hover{background:#F5F4F0;color:var(--ink)}
.moreitem.active{background:var(--purple-l);color:var(--purple);font-weight:500}

/* ---------- 空数据态 ---------- */
.vl.c-muted{color:var(--ink3);font-weight:500}
.emptybox{padding:6px 2px}
.emptyttl{font-size:13px;font-weight:600;color:var(--ink);margin-bottom:7px}
.emptybody{font-size:12px;color:var(--ink2);line-height:1.75}
.emptybody b{font-weight:500;color:var(--ink)}
.emptyacts{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:flex-start}
.emptyacts .pbtn{width:auto;flex:0 0 auto}

/* ---------- 数据管理：两条路径 ---------- */
.pathhead{margin:2px 0 14px}
.pathtitle{font-size:15px;font-weight:500;color:var(--ink);margin-bottom:5px}
.pathtip{font-size:12px;color:var(--ink3);line-height:1.7}
.pathpick{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}
.pathcard{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;
  padding:13px 15px;border:1px solid var(--line2);border-radius:11px;background:#fff;
  cursor:pointer;font-family:inherit;transition:border-color .15s,background .15s}
.pathcard b{font-size:13.5px;font-weight:500;color:var(--ink)}
.pathcard span{font-size:11.5px;color:var(--ink3);line-height:1.55}
.pathcard:hover{border-color:var(--purple-m);background:#FCFBFE}
.pathcard.active{border-color:var(--purple);background:var(--purple-l)}
.pathcard.active b{color:var(--purple)}
.pathcard.active span{color:var(--purple)}
.pathbody.hide{display:none}
.pathbody .impbtns .pbtn{width:auto}

/* ---------- 折叠区（管理 / 工程） ---------- */
.advfold{border:1px solid var(--line);border-radius:11px;background:#fff;margin-top:10px;overflow:hidden}
.advfold>summary{display:flex;align-items:center;gap:10px;padding:11px 15px;cursor:pointer;
  font-size:12.5px;color:var(--ink2);list-style:none;user-select:none}
.advfold>summary::-webkit-details-marker{display:none}
.advfold>summary::before{content:"▸";font-size:9px;color:var(--ink3);transition:transform .15s}
.advfold[open]>summary::before{transform:rotate(90deg)}
.advfold>summary:hover{background:#FBFBF8}
.advname{font-weight:500;color:var(--ink)}
.advmeta{color:var(--ink3);font-size:11.5px;margin-left:auto}
.advcard{border:none;border-top:1px solid var(--line);border-radius:0;margin:0}

.minifold{margin-top:12px;border-top:1px dashed var(--line);padding-top:10px}
.minifold>summary{cursor:pointer;font-size:12px;color:var(--ink3);list-style:none}
.minifold>summary::-webkit-details-marker{display:none}
.minifold>summary::before{content:"▸ ";font-size:9px}
.minifold[open]>summary::before{content:"▾ "}
.minifold>summary:hover{color:var(--purple)}

.judgebox{margin-top:14px;border-top:1px solid var(--line);padding-top:12px}

@media(max-width:640px){
  .pathpick{grid-template-columns:1fr}
}

/* ---------- 右侧面板：技术细节折叠 ---------- */
.panelfold{border:1px solid var(--line);border-radius:11px;background:#fff;overflow:hidden}
.panelfold>summary{display:flex;align-items:center;gap:8px;padding:11px 15px;cursor:pointer;
  font-size:12.5px;color:var(--ink2);list-style:none;user-select:none}
.panelfold>summary::-webkit-details-marker{display:none}
.panelfold>summary::before{content:"▸";font-size:9px;color:var(--ink3);transition:transform .15s}
.panelfold[open]>summary::before{transform:rotate(90deg)}
.panelfold>summary:hover{background:#FBFBF8;color:var(--ink)}
.pfbody{border-top:1px solid var(--line);padding:12px 15px 14px}
.pfsec+.pfsec{margin-top:14px;padding-top:12px;border-top:1px dashed var(--line)}
.pfsec h4{margin:0 0 8px;font-size:12px;font-weight:500;color:var(--ink2)}

/* ---------- 本地大模型 ---------- */
.lmb{display:inline-block;padding:1px 7px;border-radius:5px;font-size:10.5px;
  line-height:1.6;margin-right:8px;vertical-align:1px}
.lmb.idle{background:#F1F0EC;color:var(--ink3)}
.lmb.loading{background:#FDF3DC;color:#9A6B00}
.lmb.ready{background:#E4F5EA;color:#22794A}
.lmb.error{background:#FCE9E9;color:#B23333}

.lmstatus{margin:10px 0 4px;font-size:12px;color:var(--ink2);line-height:1.7}
.lmprog{margin-top:6px}
.lmtrack{height:4px;border-radius:3px;background:#EEEDE8;overflow:hidden}
.lmtrack i{display:block;height:100%;background:var(--purple);border-radius:3px;
  transition:width .3s ease}
.lmptxt{font-size:11.5px;color:var(--ink3);margin-top:5px}
.lmok{font-size:11.5px;color:#22794A;background:#F0FAF4;border-radius:7px;
  padding:6px 9px;line-height:1.6}
.lmerr{font-size:11.5px;color:#B23333;background:#FDF2F2;border-radius:7px;
  padding:6px 9px;line-height:1.6;word-break:break-all}

.lmout{margin-top:10px}
.lmrun{font-size:12px;color:var(--ink3);padding:8px 0}
.lmres{font-size:12.5px;color:var(--ink);line-height:1.8;background:#FBFBF8;
  border:1px solid var(--line);border-radius:9px;padding:10px 12px}
.lmmeta{font-size:11px;color:var(--ink3);margin-top:6px}

.lmwait{font-size:12px;color:var(--ink3);background:#FBFBF8;border:1px dashed var(--line2);
  border-radius:8px;padding:9px 12px;line-height:1.7}

/* 后校验介入提示：模型说错了，规则层纠正 */
.safefix{margin-top:10px;font-size:11.5px;color:#8A5A00;background:#FDF8EC;
  border-left:3px solid #E0B054;border-radius:0 7px 7px 0;padding:7px 11px;line-height:1.7}

/* 本地模型生成中 */
.lmthinking{font-size:12.5px;color:var(--ink3)}
.lmdots::after{content:"…";animation:lmdot 1.2s steps(4,end) infinite}
@keyframes lmdot{0%{opacity:.25}50%{opacity:1}100%{opacity:.25}}

/* 被否决的模型输出 */
.killed{color:var(--ink3);text-decoration:line-through}

/* ============================================================
   账号 / 登录
   ============================================================ */
.authgate{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;
  justify-content:center;padding:24px;background:#F7F6F2;
  background-image:radial-gradient(circle at 20% 15%,rgba(124,92,255,.06),transparent 45%),
                   radial-gradient(circle at 85% 80%,rgba(45,168,138,.06),transparent 45%)}
.authcard{width:100%;max-width:392px;background:#fff;border:1px solid var(--line);
  border-radius:16px;padding:26px 26px 22px;box-shadow:0 18px 48px rgba(30,25,55,.10)}

.authbrand{display:flex;align-items:center;gap:12px;margin-bottom:20px}
.authmark{width:38px;height:38px;border-radius:11px;background:var(--purple);color:#fff;
  display:flex;align-items:center;justify-content:center;font-size:19px;flex:0 0 auto;
  box-shadow:0 4px 12px rgba(124,92,255,.28)}
.authmark svg{width:20px;height:20px}
.authpicks{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:2px}
.authpicklb{font-size:11px;color:var(--ink3)}
.authpick{border:1px solid var(--line2);background:#fff;border-radius:6px;padding:3px 9px;
  font-size:11.5px;color:var(--ink2);cursor:pointer;font-family:inherit;transition:.15s}
.authpick:hover{border-color:var(--purple-m);color:var(--purple)}
.authpick.on{border-color:var(--purple);color:var(--purple);background:var(--purple-l);font-weight:500}
/* 指标卡上的公式标签 */
.mtag{display:inline-block;margin-left:6px;padding:0 5px;border-radius:4px;
  background:#F1EFFB;color:var(--purple);font-size:11px;
  font-family:"Cambria Math","Segoe UI Symbol",ui-monospace,Consolas,monospace;
  line-height:1.8;vertical-align:1px;cursor:help;letter-spacing:.2px}
.mnote{margin-top:10px;padding-top:9px;border-top:1px dashed var(--line);
  font-size:11px;color:var(--ink3);line-height:1.7}
.mnote a{color:var(--purple);cursor:pointer;text-decoration:none;margin-left:2px}
.mnote a:hover{text-decoration:underline}

.authbrand h1{margin:0;font-size:16.5px;font-weight:600;color:var(--ink);letter-spacing:.2px}
.authbrand p{margin:3px 0 0;font-size:11.5px;color:var(--ink3);line-height:1.5}

.authtabs{display:flex;gap:4px;background:#F4F3EF;border-radius:9px;padding:3px;margin-bottom:16px}
.authtab{flex:1;border:none;background:transparent;border-radius:7px;padding:7px 0;
  font-size:12.5px;color:var(--ink2);cursor:pointer;font-family:inherit;transition:.15s}
.authtab.on{background:#fff;color:var(--purple);font-weight:500;box-shadow:0 1px 3px rgba(0,0,0,.06)}

.authform{display:flex;flex-direction:column;gap:11px}
.authrow{display:flex;flex-direction:column;gap:5px}
.authrow.hide{display:none}
.authrow>span{font-size:11.5px;color:var(--ink3);letter-spacing:.3px}
.authrow input{border:1px solid var(--line2);border-radius:9px;padding:9px 11px;
  font-size:13px;font-family:inherit;color:var(--ink);background:#fff;outline:none;
  transition:border-color .15s,box-shadow .15s;width:100%;box-sizing:border-box}
.authrow input:focus{border-color:var(--purple);box-shadow:0 0 0 3px var(--purple-l)}
.authrow input::placeholder{color:#B9B6AE}

.autherr{font-size:11.5px;color:#B23333;line-height:1.6;min-height:0}
.autherr:empty{display:none}

.authgo{margin-top:4px;border:none;border-radius:9px;background:var(--purple);color:#fff;
  padding:10px 0;font-size:13.5px;font-weight:500;cursor:pointer;font-family:inherit;
  transition:background .15s}
.authgo:hover{background:#6A4BE8}
.authgo:disabled{opacity:.6;cursor:default}

.authnote{margin:14px 0 0;font-size:11px;color:var(--ink3);line-height:1.75;
  border-top:1px dashed var(--line);padding-top:12px}
.authnote b{font-weight:500;color:var(--ink2)}

/* 顶栏账号 */
.userbox{display:flex;align-items:center;gap:7px;margin-left:10px;flex:0 0 auto}
.uname{font-size:12px;color:var(--ink2);max-width:120px;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;padding:3px 9px;border-radius:7px;
  background:var(--purple-l);color:var(--purple);font-weight:500}
.ulogout{border:1px solid var(--line2);background:#fff;border-radius:7px;
  padding:4px 10px;font-size:11.5px;color:var(--ink3);cursor:pointer;font-family:inherit}
.ulogout:hover{border-color:var(--purple-m);color:var(--purple)}

@media(max-width:640px){
  .authcard{padding:22px 18px 18px}
  .uname{max-width:70px}
}

/* 三段模式按钮在窄屏下换行 */
.modeseg{flex-wrap:wrap}
.tabsep{width:1px;height:14px;background:var(--line2);align-self:center;margin:0 5px;flex-shrink:0}

/* 首屏入口卡片 */
.enter{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 2px}
.enterc{display:flex;flex-direction:column;gap:3px;text-align:left;padding:11px 13px;
  border:1px solid var(--line2);border-radius:9px;background:#FFFEFB;cursor:pointer;
  font-family:inherit;transition:border-color .15s,background .15s}
.enterc:hover{border-color:var(--purple-m);background:var(--purple-l)}
.enterc b{font-size:12.5px;color:var(--ink);font-weight:500}
.enterc:hover b{color:var(--purple)}
.enterc span{font-size:11.5px;color:var(--ink2);line-height:1.5}
.enterc.wide{grid-column:1 / -1}

/* 提示词视图 */
.promptview{display:none}
.promptview.show{display:flex}
#viewDemo.hide{display:none}
.pcol{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;overflow-y:auto;padding-right:2px}
.pcol::-webkit-scrollbar{width:6px}
.pcol::-webkit-scrollbar-thumb{background:var(--line2);border-radius:3px}
.pcol .card{margin-bottom:0}
.pnote{font-size:12px;color:var(--ink3);line-height:1.6;margin-bottom:10px}
.code{
  font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:1.75;
  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:13px 14px;
  white-space:pre-wrap;word-break:break-word;color:var(--ink2);max-height:340px;overflow-y:auto;
}
.code::-webkit-scrollbar{width:5px}
.code::-webkit-scrollbar-thumb{background:var(--line2);border-radius:3px}
.statline{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.statline span{
  font-size:11px;padding:3px 9px;border-radius:6px;background:var(--teal-l);
  color:var(--teal);border:1px solid var(--teal-m);font-weight:500;
}
.ruleitem{display:flex;gap:9px;padding:8px 0;border-bottom:1px solid var(--line);font-size:12.5px}
.ruleitem:last-child{border-bottom:none}
.ruleitem .rn{
  width:20px;height:20px;border-radius:6px;flex-shrink:0;background:var(--purple-l);
  color:var(--purple);display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:500;
}
.ruleitem .rb{color:var(--ink2);line-height:1.55}
.ruleitem .rb b{color:var(--ink);font-weight:500;display:block;margin-bottom:2px}
.ruleitem .rb code{background:var(--amber-l);color:var(--amber);padding:1px 5px;border-radius:4px;font-size:11px}
.fsitem{background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:10px;margin-bottom:9px}
.fsitem:last-child{margin-bottom:0}
.fsitem .fsq{font-size:12px;color:var(--ink);font-weight:500;margin-bottom:5px}
.fsitem .fsa{font-size:12px;color:var(--ink2);line-height:1.6;padding-left:11px;border-left:2px solid var(--purple-m)}
.pipeline{display:flex;flex-direction:column;gap:0;margin-bottom:11px}
.pstep{display:flex;align-items:flex-start;gap:10px;padding:9px 0;position:relative;opacity:.4;transition:opacity .3s}
.pstep.act{opacity:1}
.pstep .pn{
  width:22px;height:22px;border-radius:7px;flex-shrink:0;background:var(--line);color:var(--ink3);
  display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:500;transition:all .3s;z-index:1;
}
.pstep.act .pn{background:var(--purple);color:#fff}
.pstep .pt{font-size:12.5px;color:var(--ink2);line-height:1.5}
.pstep .pt b{color:var(--ink);font-weight:500;display:block;font-size:13px;margin-bottom:1px}
.pstep.act .pt b{color:var(--purple)}
.pbtn{
  padding:9px 16px;border:1px solid var(--purple-m);background:var(--purple-l);color:var(--purple);
  border-radius:9px;font-family:inherit;font-size:12.5px;font-weight:500;cursor:pointer;transition:all .15s;
}
.pbtn:hover{background:var(--purple);color:#fff;border-color:var(--purple)}
.pbtn:disabled{opacity:.5;cursor:not-allowed}
.pbtn.ghost{background:#fff;border-color:var(--line2);color:var(--ink2)}
.pbtn.ghost:hover{background:#FAFAF8;border-color:var(--purple);color:var(--purple)}
.piperesult{
  margin-top:10px;font-size:12px;color:var(--ink2);line-height:1.65;
  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:11px;display:none;
}
.piperesult.show{display:block}
.piperesult b{color:var(--purple);font-weight:500}

/* 设计决策说明（折叠） */
.dnotes{margin-top:12px;display:flex;flex-direction:column;gap:8px}
.dnote{border:1px solid var(--line);border-radius:9px;overflow:hidden;background:#FAFAF8}
.dnote summary{
  cursor:pointer;list-style:none;padding:9px 12px;font-size:12.5px;color:var(--ink);
  display:flex;align-items:center;gap:8px;font-weight:500;
}
.dnote summary::-webkit-details-marker{display:none}
.dnote summary::before{content:"▸";color:var(--purple);font-size:11px;transition:transform .15s}
.dnote[open] summary::before{transform:rotate(90deg)}
.dnote summary:hover{background:var(--purple-l)}
.dnote[open] summary{border-bottom:1px solid var(--line)}
.dnote .dbody{padding:11px 13px;font-size:12px;color:var(--ink2);line-height:1.7;background:#fff}
.dnote .dbody b{color:var(--ink);font-weight:500}
.dnote .dbody code{background:var(--amber-l);color:var(--amber);padding:1px 5px;border-radius:4px;font-size:11px}
.dnote .dbody .dtag{display:inline-block;font-size:10px;padding:1px 7px;border-radius:5px;
  background:var(--red-l);color:var(--red);margin-right:5px;font-weight:500}
.dnote .dbody .dtag.ok{background:var(--teal-l);color:var(--teal)}

/* ---------- 原生指标（厂商报告字段） ---------- */
.natnote{font-size:11px;color:var(--ink3);line-height:1.55;margin-bottom:10px;
  background:#FAFAF8;border:1px solid var(--line);border-radius:7px;padding:7px 9px}
.natnote b{color:var(--teal);font-weight:500}
.natgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.nattile{background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:8px 10px;
  display:flex;flex-direction:column;gap:3px}
.nattile > span{font-size:10.5px;color:var(--ink3)}
.natnum{font-size:16px;font-weight:500;color:var(--ink);line-height:1.1}
.natlv{font-size:14px;font-weight:500;line-height:1.2}
.natlv.ok{color:var(--teal)} .natlv.mid{color:var(--amber)} .natlv.bad{color:var(--red)}
.natline{font-size:11.5px;color:var(--ink3);margin-bottom:9px;line-height:1.5}
.natline b{color:var(--ink);font-weight:500}
.natsec{font-size:10.5px;color:var(--ink3);margin:10px 0 5px;letter-spacing:.02em}
.natempty{font-size:12px;color:var(--ink3);line-height:1.6}
.natfold{border:1px solid var(--line);border-radius:8px;margin-top:9px;overflow:hidden;background:#FAFAF8}
.natfold summary{cursor:pointer;list-style:none;padding:7px 10px;font-size:11.5px;color:var(--ink2)}
.natfold summary::-webkit-details-marker{display:none}
.natfold summary::before{content:"▸";color:var(--purple);font-size:10px;margin-right:6px;display:inline-block;transition:transform .15s}
.natfold[open] summary::before{transform:rotate(90deg)}
.natfold .in{padding:2px 10px 9px}

/* ---------- 对话判定结论徽章 ---------- */
.vbadge{
  display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:500;
  padding:6px 13px;border-radius:9px;margin:0 0 10px;border:1px solid;line-height:1.2;
}
.vbadge .vd{font-size:10px;font-weight:400;opacity:.75;padding-left:2px}
.vbadge.danger{background:var(--red-l);border-color:var(--red-m);color:var(--red)}
.vbadge.warn{background:var(--amber-l);border-color:var(--amber-m);color:var(--amber)}
.vbadge.ok{background:var(--teal-l);border-color:var(--teal-m);color:var(--teal)}
.vbadge.info{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple)}
.vbadge.muted{background:#FAFAF8;border-color:var(--line2);color:var(--ink2)}

/* ---------- 对话：指标条 ---------- */
.dlgbar{position:relative;height:20px;border-radius:999px;background:#F0F0EC;overflow:hidden;margin:8px 0 12px}
.dlgbar i{display:block;height:100%;border-radius:999px}
.dlgbar span{position:absolute;right:10px;top:0;line-height:20px;font-size:11px;color:var(--ink2);font-weight:500}
.bubble ul{margin:6px 0;padding-left:18px}
.bubble ul li{margin:3px 0;line-height:1.6}
.bubble table{width:100%;border-collapse:collapse;font-size:12.5px;margin:8px 0}
.bubble table th{text-align:left;padding:6px 9px;background:var(--purple-l);color:var(--purple);
  font-weight:500;border:1px solid var(--purple-m);font-size:12px}
.bubble table td{padding:6px 9px;border:1px solid var(--line);color:var(--ink2)}
.bubble table tr:nth-child(even) td{background:#FCFCFA}

/* ---------- 数据管理：档案池 ---------- */
.poolcnt{float:right;font-size:11.5px;font-weight:400;color:var(--purple);
  background:var(--purple-l);border:1px solid var(--purple-m);padding:2px 9px;border-radius:999px}
.poollist{margin-top:11px;max-height:430px;overflow-y:auto;border:1px solid var(--line);border-radius:10px}
.poollist::-webkit-scrollbar{width:6px}
.poollist::-webkit-scrollbar-thumb{background:var(--line2);border-radius:3px}
.prow{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--line);
  font-size:12px;transition:background .12s}
.prow:last-child{border-bottom:none}
.prow:hover{background:#FAFAF8}
.prow.active{background:var(--purple-l)}
.prow .psubj{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:var(--ink);
  flex:0 0 auto;min-width:74px}
.pname{font-size:12px;color:var(--ink);font-weight:500;flex:0 0 auto;min-width:48px}
.ptag{font-size:10px;padding:1px 7px;border-radius:999px;flex:0 0 auto;font-weight:500}
.ptag.builtin{background:#F0F0EC;color:var(--ink3)}
.ptag.user{background:var(--teal-l);color:var(--teal);border:1px solid var(--teal-m)}
.prow .pmeta{flex:1;min-width:0;color:var(--ink3);font-size:11.5px;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.pbtns{display:flex;gap:5px;flex:0 0 auto}
.mini{padding:3px 10px;border-radius:7px;border:1px solid var(--line2);background:#fff;
  font-family:inherit;font-size:11px;color:var(--ink2);cursor:pointer;transition:all .13s}
.mini:hover{border-color:var(--purple);color:var(--purple);background:var(--purple-l)}
.mini.del:hover{border-color:var(--red);color:var(--red);background:var(--red-l)}

/* ---------- 数据管理：文件上传 ---------- */
.dropzone{margin-top:10px;border:1.5px dashed var(--line2);border-radius:11px;padding:22px 16px;
  text-align:center;font-size:12.5px;color:var(--ink2);cursor:pointer;transition:all .15s;background:#FAFAF8}
.dropzone:hover,.dropzone.on{border-color:var(--purple);background:var(--purple-l);color:var(--purple)}
.dropzone b{color:var(--purple);font-weight:500}
.dropzone .uphint{display:block;margin-top:7px;font-size:11px;color:var(--ink3)}
.upfeed{margin-top:10px;font-size:12px;line-height:1.6;display:none}
.upfeed.show{display:block}
.upitem{padding:8px 10px;border-radius:8px;margin-bottom:6px;border:1px solid}
.upitem:last-child{margin-bottom:0}
.upitem.ok{background:var(--teal-l);border-color:var(--teal-m);color:var(--teal)}
.upitem.bad{background:var(--red-l);border-color:var(--red-m);color:var(--red)}
.upitem b{font-weight:500}
.upitem .uphint{display:block;margin-top:4px;font-size:11px;color:var(--ink3)}
.upitem .uphint code{background:var(--amber-l);color:var(--amber);padding:1px 5px;border-radius:4px;font-size:11px}
.upsum{margin-top:7px;font-size:12px;color:var(--ink2);background:#FAFAF8;
  border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.upsum b{color:var(--purple);font-weight:500}

/* ---------- 数据导入 ---------- */
.impgrid{display:flex;gap:12px;align-items:flex-start}
.impcol{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px}
.impta{
  width:100%;min-height:150px;resize:vertical;padding:11px 13px;border:1px solid var(--line2);border-radius:9px;
  font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.65;
  background:#FAFAF8;color:var(--ink);outline:none;
}
.impta:focus{border-color:var(--purple);background:#fff}
.impbtns{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.impfeed{margin-top:10px;font-size:12px;line-height:1.6;padding:9px 11px;border-radius:8px;display:none}
.impfeed.ok{display:block;background:var(--teal-l);border:1px solid var(--teal-m);color:var(--teal)}
.impfeed.bad{display:block;background:var(--red-l);border:1px solid var(--red-m);color:var(--red)}
.impfeed b{font-weight:500}
.imptable{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:4px}
.imptable th{
  text-align:left;padding:7px 9px;background:var(--purple-l);color:var(--purple);
  font-weight:500;border:1px solid var(--purple-m);font-size:12px;
}
.imptable td{padding:7px 9px;border:1px solid var(--line);color:var(--ink2)}
.imptable tr:nth-child(even) td{background:#FCFCFA}
.lvpill{font-size:11px;padding:2px 9px;border-radius:6px;font-weight:500}
.lvpill.hi{background:var(--red-l);color:var(--red);border:1px solid var(--red-m)}
.lvpill.mid{background:var(--amber-l);color:var(--amber);border:1px solid var(--amber-m)}
.lvpill.lo{background:var(--teal-l);color:var(--teal);border:1px solid var(--teal-m)}
.impwarn{margin-top:9px;font-size:11.5px;color:var(--amber);background:var(--amber-l);
  border:1px solid var(--amber-m);padding:7px 10px;border-radius:7px;line-height:1.55}
.impverdict{
  display:flex;align-items:center;gap:11px;padding:13px 15px;border-radius:10px;margin-bottom:12px;
}
.impverdict .ivl{font-size:11.5px;color:var(--ink3)}
.impverdict .ivv{font-size:19px;font-weight:500}
.impverdict.danger{background:var(--red-l);border:1px solid var(--red-m)}
.impverdict.danger .ivv{color:var(--red)}
.impverdict.warn{background:var(--amber-l);border:1px solid var(--amber-m)}
.impverdict.warn .ivv{color:var(--amber)}
.impverdict.ok{background:var(--teal-l);border:1px solid var(--teal-m)}
.impverdict.ok .ivv{color:var(--teal)}
.impverdict.muted{background:#FAFAF8;border:1px solid var(--line)}
.impverdict.muted .ivv{color:var(--ink2)}
.impmeta{margin-top:11px;font-size:12px;color:var(--ink3);line-height:1.6}
.impmeta code{background:var(--amber-l);color:var(--amber);padding:1px 6px;border-radius:4px;font-size:11.5px}
.flexnote p{font-size:12.5px;color:var(--ink2);line-height:1.7;margin-bottom:8px}
.flexnote p:last-child{margin-bottom:0}
.flexnote code{background:var(--amber-l);color:var(--amber);padding:1px 5px;border-radius:4px;font-size:11.5px}
.flexnote b{color:var(--ink);font-weight:500}

/* ---------- 状态趋势 ---------- */
.trendwrap{display:flex;gap:14px;align-items:flex-start}
.trendchart{flex:1.3;min-width:0;background:#fff;border:1px solid var(--line);border-radius:11px;padding:10px}
.trendsvg{width:100%;height:auto;display:block}
.trendside{flex:1;min-width:0;display:flex;flex-direction:column;gap:11px}
.tvcurrent{background:#FAFAF8;border:1px solid var(--line);border-radius:10px;padding:12px}
.tvtitle{font-size:11.5px;color:var(--ink3);margin-bottom:9px}
.tvgrid{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.tvitem{display:flex;flex-direction:column;gap:2px}
.tvitem span{font-size:10.5px;color:var(--ink3)}
.tvitem b{font-size:14px;font-weight:500;color:var(--ink)}
.tvdesc{font-size:12.5px;color:var(--ink2);line-height:1.7;background:var(--purple-l);
  border:1px solid var(--purple-m);border-radius:10px;padding:11px 13px}
.tvdesc b{color:var(--purple);font-weight:500}
.tvlegend{display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--ink2)}
.lgi{display:flex;align-items:center;gap:8px;line-height:1.4}
.lgi i{width:13px;height:13px;border-radius:4px;border:1px solid;flex:0 0 13px;display:block}
.tvswitch{display:flex;align-items:center;gap:9px;font-size:12px;color:var(--ink3)}
.tvswitch select{
  flex:1;padding:7px 9px;border:1px solid var(--line2);border-radius:8px;
  font-size:12px;font-family:inherit;background:#FAFAF8;color:var(--ink);outline:none;cursor:pointer;
}

/* ---------- 测试面板 ---------- */
.teststat{margin-top:11px;font-size:12.5px;line-height:1.6;padding:10px 12px;border-radius:9px;display:none}
.teststat.ok{display:block;background:var(--teal-l);border:1px solid var(--teal-m);color:var(--teal)}
.teststat.bad{display:block;background:var(--red-l);border:1px solid var(--red-m);color:var(--red)}
.teststat b{font-weight:500}
.testlist{display:flex;flex-direction:column}
.testitem{display:flex;gap:10px;padding:9px 10px;border-radius:8px;border:1px solid transparent;
  border-bottom:1px solid var(--line);align-items:flex-start}
.testitem:last-child{border-bottom:none}
.testitem.done{background:#FCFCFA}
.testitem.fail{background:var(--red-l);border-color:var(--red-m)}
.tstat{width:19px;height:19px;border-radius:6px;flex-shrink:0;display:flex;align-items:center;
  justify-content:center;font-size:11px;font-weight:500;background:var(--line);color:var(--ink3)}
.tstat.ok{background:var(--teal);color:#fff}
.tstat.bad{background:var(--red);color:#fff}
.tbody{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.tq{font-size:12.5px;color:var(--ink);font-weight:500}
.tq em{font-weight:400;color:var(--ink3);font-style:normal;font-size:11.5px}
.texp{font-size:11.5px;color:var(--ink3)}
.texp b{color:var(--purple);font-weight:500}
.texp em{font-style:normal;color:var(--ink3)}
.tres{font-size:11.5px}
.tactual.ok{color:var(--teal);font-weight:500}
.tactual.bad{color:var(--red);font-weight:500}

/* ---------- 主动巡检 ---------- */
.patrolctl{display:flex;align-items:center;gap:11px;padding:12px 14px;
  background:var(--teal-l);border:1px solid var(--teal-m);border-radius:10px}
.ptxt{display:flex;flex-direction:column;gap:2px}
.ptxt b{font-size:12.5px;color:var(--teal);font-weight:500}
.ptxt span{font-size:11.5px;color:var(--teal);opacity:.85}
.ptxt em{font-style:normal;font-weight:500}
.cfgrow{display:flex;align-items:center;gap:10px;margin-bottom:9px}
.cfgrow label{width:88px;flex-shrink:0;font-size:12px;color:var(--ink3)}
.cfgrow input[type=text],.cfgrow input[type=password],.cfgrow select{
  flex:1;padding:7px 10px;border:1px solid var(--line2);border-radius:8px;
  font-size:12px;font-family:inherit;background:#FAFAF8;color:var(--ink);outline:none;
}
.cfgrow input:focus,.cfgrow select:focus{border-color:var(--purple);background:#fff}
.cfgrow input[type=range]{flex:1;accent-color:var(--purple)}
.rangeval{font-size:12px;color:var(--purple);font-weight:500;width:38px;text-align:right}
.patrolstat{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-top:12px}
.psitem{background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:10px;
  display:flex;flex-direction:column;gap:2px}
.psitem span{font-size:10.5px;color:var(--ink3)}
.psitem b{font-size:18px;font-weight:500;color:var(--purple);line-height:1.1}
.psitem small{font-size:10.5px;color:var(--ink3)}
.pempty{font-size:12px;color:var(--ink3);padding:12px;text-align:center;background:#FAFAF8;
  border:1px dashed var(--line2);border-radius:9px}
.plogitem{display:flex;gap:11px;padding:8px 0;border-bottom:1px solid var(--line);font-size:12.5px;align-items:center}
.plogitem:last-child{border-bottom:none}
.ptime{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:var(--ink3);flex-shrink:0}
.pttl{color:var(--ink2)}
.plogitem.urgent .pttl{color:var(--red);font-weight:500}
.plogitem.warn .pttl{color:var(--amber);font-weight:500}

/* ---------- 主动巡检 · 5 页公用 ---------- */
.moregroup{padding:7px 11px 3px;font-size:10.5px;color:var(--ink3);
  border-top:1px solid var(--line);margin-top:4px;letter-spacing:.3px}
.moremenu{max-height:calc(100vh - 96px);overflow-y:auto}
.psub{display:flex;gap:4px;flex-wrap:wrap;margin-top:11px}
.psub button{padding:5px 11px;border-radius:7px;border:1px solid var(--line2);
  background:#fff;font-family:inherit;font-size:12px;color:var(--ink3);cursor:pointer;transition:all .15s}
.psub button:hover{border-color:var(--purple-m);color:var(--ink)}
.psub button.on{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple);font-weight:500}
.pcount{font-size:11px;color:var(--ink3);font-weight:400;margin-left:6px}
.rangeval.wide{width:auto;min-width:66px}
.pbtn.danger{background:var(--red);border-color:var(--red);color:#fff}
/* 骨架里的 .pbtn 默认 width:100%，在巡检页的多按钮行里会变成四条通栏，改成自适应 */
.impbtns .pbtn,.plogbar .pbtn{width:auto}
.cfgrow select{max-width:210px;flex:0 1 210px}
.phits{display:flex;flex-direction:column;gap:6px}
.phit{display:flex;align-items:center;gap:9px;font-size:12.5px;padding:7px 11px;
  border:1px solid var(--line);border-radius:8px;background:#FAFAF8}
.phit .pd{width:7px;height:7px;border-radius:50%;background:var(--line2);flex-shrink:0}
.phit.hit{background:var(--amber-l);border-color:var(--amber-m)}
.phit.hit .pd{background:var(--amber)}
.phit .pn{font-weight:500;color:var(--ink);flex-shrink:0}
.phit .pq{margin-left:auto;font-size:11.5px;color:var(--ink3)}
.phit.hit .pq{color:var(--amber);font-weight:500}
.plast{display:flex;flex-direction:column;gap:7px}
.plastrow{display:flex;gap:12px;font-size:12.5px;align-items:baseline}
.plastrow>span{width:72px;flex-shrink:0;color:var(--ink3);font-size:11.5px}
.plastrow b{color:var(--ink);font-weight:500;display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.plastrow .lvpill{white-space:nowrap;flex:0 0 auto}
.plogdel{margin-left:auto;border:none;background:transparent;color:var(--ink3);cursor:pointer;
  font-size:11.5px;padding:2px 8px;border-radius:6px;font-family:inherit;flex-shrink:0;transition:all .15s}
.plogdel:hover{background:var(--red-l);color:var(--red)}
.plogbar{display:flex;gap:10px;align-items:center;margin-bottom:9px;flex-wrap:wrap}
.pcfg{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px;padding:10px 12px;
  background:var(--purple-l);border:1px solid var(--purple-m);border-radius:9px}
.pcfg span{font-size:11px;color:var(--ink3)}
.pcfg b{font-size:12px;color:var(--purple);font-weight:500;margin-right:10px}
.pcfgcmp{margin-top:8px}
.pcfgcmp>div{display:flex;gap:12px;font-size:12px;align-items:baseline}
.pcfgcmp span{color:var(--ink3);width:88px;flex-shrink:0}
.pcfgcmp b{color:var(--ink);font-weight:500}
.imptable tr.cur td{background:var(--purple-l)!important;color:var(--purple)}
.pq.muted{font-size:11.5px;color:var(--ink3)}
.sci{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:10px;background:#FCFCFA}
.sci h4{font-size:12.5px;font-weight:500;color:var(--ink);margin-bottom:7px;
  display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.sci .tag2{font-size:11.5px;padding:2px 9px;border-radius:6px;background:var(--purple-l);
  color:var(--purple);font-weight:500}
.sci .pw{font-size:10.5px;padding:1px 7px;border-radius:5px;font-weight:400}
.sci .pw.pw-mid{background:var(--amber-l);color:var(--amber);border:1px solid var(--amber-m)}
.sci .pw.pw-eng{background:#EFEFEC;color:var(--ink3);border:1px solid var(--line2)}
.sci p{font-size:12px;color:var(--ink2);line-height:1.8;margin:0 0 7px}
.sci p:last-child{margin-bottom:0}
.sci em{font-style:normal;color:var(--ink);font-weight:500}
.sci .cite{font-size:11px;color:var(--ink3);line-height:1.6;padding-top:6px;
  border-top:1px dashed var(--line2);font-style:italic}
.scirow{display:flex;gap:12px;padding:9px 0;border-bottom:1px solid var(--line);align-items:flex-start}
.scirow:last-child{border-bottom:none}
.scirow .pn{width:132px;flex-shrink:0;font-size:12px;font-weight:500;color:var(--ink)}
.scirow .pd2{font-size:12px;color:var(--ink2);line-height:1.7}
.porder{display:flex;flex-direction:column;gap:8px}
.porow{display:flex;gap:10px;align-items:flex-start;font-size:12.5px}
.porow b{width:19px;height:19px;border-radius:6px;background:var(--purple-l);color:var(--purple);
  display:flex;align-items:center;justify-content:center;font-size:11px;flex-shrink:0;font-weight:500}
.porow span{font-weight:500;color:var(--ink);width:96px;flex-shrink:0}
.porow em{font-style:normal;color:var(--ink3);flex:1;line-height:1.6}
.plimits{display:flex;flex-direction:column;gap:9px}
.plimit{display:flex;gap:11px;align-items:flex-start;padding:10px 12px;background:#FAFAF8;
  border:1px solid var(--line);border-radius:9px}
.plimit b{width:19px;height:19px;border-radius:6px;background:var(--amber-l);color:var(--amber);
  display:flex;align-items:center;justify-content:center;font-size:11px;flex-shrink:0;font-weight:500}
.plimit span{font-size:12px;color:var(--ink2);line-height:1.75}
.plimit em{font-style:normal;color:var(--ink);font-weight:500}

/* 主动推送消息气泡 */
.proactive{display:flex;gap:9px}
.proactive .pav{
  width:26px;height:26px;border-radius:7px;flex-shrink:0;display:flex;align-items:center;
  justify-content:center;font-size:10px;font-weight:500;background:var(--teal);color:#fff;
}
.proactive .pbody{flex:1;min-width:0;border-radius:10px;padding:10px 12px;border:1px solid}
.proactive.urgent .pbody{background:var(--red-l);border-color:var(--red-m)}
.proactive.warn .pbody{background:var(--amber-l);border-color:var(--amber-m)}
.proactive.info .pbody{background:var(--teal-l);border-color:var(--teal-m)}
.ptitle{font-size:12.5px;font-weight:500;margin-bottom:5px}
.proactive.urgent .ptitle{color:var(--red)}
.proactive.warn .ptitle{color:var(--amber)}
.proactive.info .ptitle{color:var(--teal)}
.ptext{font-size:12.5px;color:var(--ink2);line-height:1.65}
.ptext b{color:var(--ink);font-weight:500}
.pmeta{margin-top:6px;font-size:10.5px;color:var(--ink3)}
.pact{margin-top:9px}
.pact .pbtn{padding:7px 14px;font-size:12px}

/* ---------- 状态自评 ---------- */
.iqprogress{height:6px;border-radius:999px;background:var(--line);overflow:hidden;margin:4px 0 8px}
.iqbar{height:100%;width:0;border-radius:999px;background:var(--purple);transition:width .3s}
.iqmeta{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:var(--ink3);flex-wrap:wrap}
.iqmeta span:last-child{color:var(--ink3);opacity:.85}
.iqlist{display:flex;flex-direction:column;gap:10px}
.iqlist .iqlist{gap:0}
.iqcard{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 13px}
.iqhead{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.iqn{width:20px;height:20px;border-radius:6px;flex-shrink:0;background:var(--purple-l);color:var(--purple);
  display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:500}
.iqdim{font-size:10.5px;padding:2px 8px;border-radius:999px;flex-shrink:0;font-weight:500}
.iqdim.fatigue{background:var(--red-l);color:var(--red)}
.iqdim.focus{background:var(--purple-l);color:var(--purple)}
.iqdim.stress{background:var(--amber-l);color:var(--amber)}
.iqt{font-size:12.5px;color:var(--ink);line-height:1.5}
.iqopts{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.iqopt{display:flex;align-items:flex-start;gap:7px;padding:8px 10px;border:1px solid var(--line);
  border-radius:8px;cursor:pointer;transition:all .14s;background:#FAFAF8}
.iqopt:hover{border-color:var(--purple-m);background:var(--purple-l)}
.iqopt input{margin:1px 0 0;accent-color:var(--purple);flex-shrink:0}
.iqopt span{font-size:12px;color:var(--ink2);line-height:1.45}
.iqopt:has(input:checked){border-color:var(--purple);background:var(--purple-l)}
.iqopt:has(input:checked) span{color:var(--purple);font-weight:500}
@media(max-width:1100px){.iqopts{grid-template-columns:1fr}}

/* ---------- 知识库（增量视图样式） ---------- */
.kbwrap{display:flex;gap:14px;align-items:flex-start}
.kbnav{flex:0 0 172px;display:flex;flex-direction:column;gap:3px;position:sticky;top:0}
.kbnav button{
  text-align:left;padding:9px 11px;border-radius:9px;border:1px solid transparent;background:transparent;
  font-family:inherit;font-size:12.5px;color:var(--ink3);cursor:pointer;transition:all .14s;line-height:1.35;
}
.kbnav button:hover{color:var(--purple);background:var(--purple-l)}
.kbnav button.active{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple);font-weight:500}
.kbnav .kbsec{
  font-size:10.5px;color:var(--ink3);opacity:.75;padding:9px 11px 4px;letter-spacing:.04em;
}
.kbdoc{flex:1;min-width:0}
.kbarticle{background:#fff;border:1px solid var(--line);border-radius:11px;padding:20px 22px}
.kbarticle h2{font-size:16px;font-weight:500;color:var(--ink);margin-bottom:4px}
.kbarticle .kbsub{font-size:12px;color:var(--ink3);margin-bottom:16px;padding-bottom:13px;border-bottom:1px solid var(--line)}
.kbarticle h3{
  font-size:13.5px;font-weight:500;color:var(--ink);margin:18px 0 8px;
  display:flex;align-items:center;gap:7px;
}
.kbarticle h3::before{content:"";width:3px;height:13px;border-radius:2px;background:var(--purple);flex:0 0 3px}
.kbarticle h3:first-of-type{margin-top:0}
.kbarticle p{font-size:13px;color:var(--ink2);line-height:1.8;margin-bottom:10px}
.kbarticle strong{color:var(--ink);font-weight:500}
.kbarticle em{font-style:normal;color:var(--purple);font-weight:500}
.kbarticle ul{margin:0 0 11px;padding-left:0;list-style:none}
.kbarticle li{
  font-size:13px;color:var(--ink2);line-height:1.75;margin-bottom:6px;
  padding-left:17px;position:relative;
}
.kbarticle li::before{
  content:"";position:absolute;left:4px;top:9px;width:5px;height:5px;border-radius:2px;
  background:var(--purple-m);
}
.kbarticle li b{color:var(--ink);font-weight:500}
.kbcode{
  font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:1.7;
  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:12px 14px;
  white-space:pre-wrap;word-break:break-word;color:var(--ink2);margin-bottom:12px;
}
.kbcallout{
  background:var(--purple-l);border:1px solid var(--purple-m);border-radius:10px;
  padding:12px 14px;margin:14px 0;font-size:12.5px;color:var(--ink2);line-height:1.75;
}
.kbcallout b{color:var(--purple);font-weight:500;display:block;margin-bottom:4px}
.kbcallout.warn{background:var(--amber-l);border-color:var(--amber-m)}
.kbcallout.warn b{color:var(--amber)}
.kbcallout.danger{background:var(--red-l);border-color:var(--red-m)}
.kbcallout.danger b{color:var(--red)}
.kbcallout.ok{background:var(--teal-l);border-color:var(--teal-m)}
.kbcallout.ok b{color:var(--teal)}
.kbtable{width:100%;border-collapse:collapse;font-size:12.5px;margin:4px 0 13px}
.kbtable th{
  text-align:left;padding:8px 10px;background:var(--purple-l);color:var(--purple);
  font-weight:500;border:1px solid var(--purple-m);font-size:12px;
}
.kbtable td{padding:8px 10px;border:1px solid var(--line);color:var(--ink2);line-height:1.6}
.kbtable tr:nth-child(even) td{background:#FCFCFA}
.kbtable td b{color:var(--ink);font-weight:500}
.kbfaq{border-bottom:1px solid var(--line);padding:11px 0}
.kbfaq:last-child{border-bottom:none;padding-bottom:0}
.kbfaq .q{font-size:13px;color:var(--ink);font-weight:500;margin-bottom:6px;display:flex;gap:8px}
.kbfaq .q span{
  flex:0 0 auto;width:17px;height:17px;border-radius:5px;background:var(--purple-l);color:var(--purple);
  font-size:10.5px;display:flex;align-items:center;justify-content:center;margin-top:1px;
}
.kbfaq .a{font-size:12.5px;color:var(--ink2);line-height:1.8;padding-left:25px}
.kbfaq .a b{color:var(--ink);font-weight:500}
@media(max-width:1100px){
  .kbwrap{flex-direction:column}
  .kbnav{flex:none;flex-direction:row;flex-wrap:wrap;position:static;width:100%}
  .kbnav .kbsec{display:none}
}

/* ---------- 模态徽标 ---------- */
.modebadge{
  font-size:11px;padding:3px 9px;border-radius:999px;font-weight:500;margin-left:auto;
  border:1px solid;white-space:nowrap;
}
.modebadge.off{background:#FAFAF8;border-color:var(--line2);color:var(--ink3)}
.modebadge.on{background:var(--teal-l);border-color:var(--teal-m);color:var(--teal)}
.modebadge.warn{background:var(--amber-l);border-color:var(--amber-m);color:var(--amber)}
.modebadge.busy{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple)}
.moderow{display:flex;align-items:center;gap:10px;margin-bottom:11px}
.modelabel{font-size:12px;color:var(--ink3);width:64px;flex-shrink:0}
.modeseg{display:flex;gap:3px;background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:3px}
.mseg{
  padding:6px 12px;border-radius:7px;border:none;background:transparent;font-family:inherit;
  font-size:12px;color:var(--ink3);cursor:pointer;transition:all .15s;
}
.mseg.active{background:var(--purple);color:#fff;font-weight:500}
.llmcfg{border-top:1px solid var(--line);padding-top:11px}
.llmcfg.hide{display:none}
.cfgnote{font-size:11px;color:var(--ink3);line-height:1.55;margin-top:8px}
.modeprobe{margin-top:9px}
.tempnote{font-size:11.5px;color:var(--amber);background:var(--amber-l);border:1px solid var(--amber-m);
  padding:7px 10px;border-radius:7px;line-height:1.55;margin-bottom:10px;display:none}
.tempnote.show{display:block}

/* ---------- F1 信号解剖台 ---------- */
.sigwrap{margin-top:14px}
.sigtag-sm{font-size:11px;font-weight:400;color:var(--teal);background:var(--teal-l);
  padding:2px 8px;border-radius:5px;margin-left:8px;vertical-align:middle}
.sighead{display:flex;align-items:center;justify-content:space-between;gap:12px;
  margin-bottom:8px;flex-wrap:wrap}
.siglead{font-size:12.5px;color:var(--ink2)}
.sigbtns{display:flex;gap:8px}
.siginput{width:100%;min-height:60px;max-height:110px;font-family:ui-monospace,Menlo,monospace;
  font-size:11px;line-height:1.5;padding:10px 12px;border:1px solid var(--line2);
  border-radius:8px;background:#FCFCFA;color:var(--ink);resize:vertical}
.sigmeta{font-size:11.5px;color:var(--ink3);margin-top:6px}
.sigout{margin-top:12px}
.sigrun{font-size:12.5px;color:var(--ink2);padding:16px;text-align:center;
  background:#FAFAF8;border-radius:8px}
.sigerr{font-size:12.5px;color:var(--red);background:var(--red-l);padding:10px 14px;border-radius:8px}
.sigcard{border:1px solid var(--line2);border-radius:10px;padding:14px 16px;background:#FFFEFB}
.sigcard+.sigcard{margin-top:12px}
.sigcardhead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.sigtag{font-size:11px;background:var(--purple-l);color:var(--purple);padding:2px 8px;
  border-radius:5px;font-weight:500}
.siginfo{font-size:11.5px;color:var(--ink3);font-family:ui-monospace,Menlo,monospace}
.sigsec{font-size:11.5px;color:var(--ink2);margin:12px 0 5px}
.sigsvg{width:100%;height:64px;display:block;background:#FAFAF8;border-radius:6px;
  border:1px solid var(--line2)}
.sigfoot{display:flex;gap:18px;flex-wrap:wrap;font-size:12px;color:var(--ink2);margin-top:12px}
.sigfoot b{color:var(--ink);font-weight:500}
.sigcmp{margin-top:12px;padding:10px 12px;background:#F7F7F4;border-radius:8px;
  border:1px solid var(--line2)}
.scrow{display:flex;justify-content:space-between;gap:12px;font-size:11.5px;padding:2px 0}
.sck{color:var(--ink2)}
.scv{font-family:ui-monospace,Menlo,monospace;color:var(--ink)}
.scrow.ok .scv{color:var(--teal);font-weight:500}
.scnote{font-size:11.5px;color:var(--ink2);line-height:1.6;margin-top:8px;padding-top:8px;
  border-top:1px dashed var(--line2)}

/* ---------- F2 判定沙盘 ---------- */
.sbmain{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start}
.sbchart{min-width:0;background:#fff;border:1px solid var(--line);border-radius:11px;padding:10px}
.sbchart svg{max-height:360px}
.sbfigcap{font-size:11.5px;color:var(--ink2);line-height:1.7;margin-top:8px}
.sbpanel{min-width:0}
.sbfoot{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;
  margin-top:14px;padding-top:12px;border-top:1px dashed var(--line2)}
.sbrow{margin-bottom:14px}
.sbrowtop{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px}
.sbname{font-size:12.5px;color:var(--ink);font-weight:500}
.sbval{font-size:13px;color:var(--purple);font-weight:500;font-family:ui-monospace,Menlo,monospace}
.sbslider{width:100%;accent-color:var(--purple);height:18px;cursor:pointer}
.sbhint{font-size:11px;color:var(--ink3);margin-top:3px}
.sbout{border:1px solid var(--line2);border-radius:10px;padding:14px;background:#FFFEFB}
.sbverdict{font-size:14px;font-weight:500;margin-bottom:9px;color:var(--ink)}
.sbflip{font-size:12px;color:var(--ink2);line-height:1.65;padding:9px 11px;
  background:var(--amber-l);border:1px solid var(--amber-m);border-radius:7px;margin-bottom:10px}
.sbflip b{color:var(--ink);font-weight:500}
.sbflip.stop{background:var(--red-l);border-color:var(--red-m);color:var(--red)}
.sbflip.stop b{color:var(--red)}
.sbpath{font-size:11.5px;color:var(--ink3);line-height:1.75;
  font-family:ui-monospace,Menlo,monospace}
.sbpair{display:flex;align-items:center;gap:10px;margin-top:14px;padding-top:12px;
  border-top:1px dashed var(--line2);flex-wrap:wrap}
.sbn{font-size:11.5px;color:var(--ink3)}
.pairquery{font-size:12px;color:var(--ink2);margin:12px 0 8px}
.pairgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.paircard{border:1px solid var(--line2);border-radius:9px;padding:11px 13px;background:#FFFEFB}
.paircard.good{border-color:var(--teal-m);background:var(--teal-l)}
.paircard.bad{border-color:var(--red-m);background:var(--red-l)}
.pairname{font-size:12px;color:var(--ink);font-weight:500}
.pairname span{color:var(--ink3);font-weight:400;font-size:11px}
.pairverdict{font-size:13.5px;font-weight:500;margin:5px 0 7px;color:var(--ink)}
.paircard.good .pairverdict{color:var(--teal)}
.paircard.bad .pairverdict{color:var(--red)}
.pairnum{font-size:11.5px;color:var(--ink2);line-height:1.65;
  font-family:ui-monospace,Menlo,monospace}

/* ---------- F4 规则实验台 ---------- */
.labgrid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start;margin-bottom:14px}
.labsum{border:1px solid var(--line2);border-radius:10px;padding:12px 14px;background:#FFFEFB}
.labcount{font-size:12.5px;color:var(--ink);line-height:1.6}
.labcount b{color:var(--amber);font-weight:500}
.labcount.ok b{color:var(--teal)}
.labsub{font-size:11.5px;color:var(--ink3);line-height:1.6}
.lablist{margin-top:9px;display:flex;flex-direction:column;gap:5px}
.labitem{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--ink2);
  font-family:ui-monospace,Menlo,monospace}
.labitem>span:first-child{min-width:52px;color:var(--ink)}
.labfrom{color:var(--ink3)}
.labarrow{color:var(--ink3)}
.labto{color:var(--amber);font-weight:500}
.labtable{margin-top:2px}
.labtable td{font-size:11.5px}
.lablv{font-size:10.5px;color:var(--ink3);margin-left:3px}
.labchgrow{background:#FEFBF2}
.labnow{font-weight:500;color:var(--amber)}
.labflag{color:var(--amber);font-size:11px;font-weight:500}
.labno{color:var(--ink3);font-size:11px}

/* ---------- F5 计划评审 ---------- */
.pcbox{border:1px solid var(--line2);border-radius:10px;padding:12px 14px;background:#FFFEFB;margin-top:10px}
.pcrow{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.pcrow.wide{flex-direction:column;align-items:stretch;gap:5px}
.pcrow label{font-size:11.5px;color:var(--ink2);flex-shrink:0}
.pcrow input{font-family:inherit;font-size:12.5px;padding:6px 9px;border:1px solid var(--line2);
  border-radius:7px;background:#fff;color:var(--ink);width:78px}
.pcrow.wide input{width:100%}
.pcrow input:focus{outline:none;border-color:var(--purple)}
.pcbtns{display:flex;gap:8px;margin-top:4px}
.pissue{display:flex;flex-direction:column;gap:2px;padding:9px 11px;margin-top:8px;
  background:var(--amber-l);border:1px solid var(--amber-m);border-radius:8px}
.pissue b{font-size:12px;color:var(--ink);font-weight:500}
.pissue span{font-size:11.5px;color:var(--ink2);line-height:1.6}
.pok{display:block;padding:9px 11px;margin-top:8px;background:var(--teal-l);
  border:1px solid var(--teal-m);border-radius:8px;font-size:12px;color:var(--teal)}
.psec{font-size:11.5px;color:var(--ink3);margin:12px 0 5px}
.pchg{margin:0;padding-left:18px;font-size:12px;color:var(--ink2);line-height:1.75}
.pchg li{margin-bottom:3px}
.pfoot{display:flex;gap:8px;margin-top:12px}
.pnote2{font-size:11px;color:var(--ink3);line-height:1.6;margin-top:8px}
.prest td{color:var(--ink3);font-style:italic;background:#FAFAF8}

/* ---------- F6 首屏评估状态条 ---------- */
.evalbar{display:flex;align-items:center;justify-content:space-between;gap:14px;
  padding:8px 18px;background:#F7F7F4;border-bottom:1px solid var(--line);
  font-size:12.5px;flex-shrink:0}
.evalbar.urgent{background:var(--amber-l);border-bottom-color:var(--amber-m)}
.evb-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.evb-dot{width:7px;height:7px;border-radius:50%;background:var(--ink3);flex-shrink:0}
.evalbar.urgent .evb-dot{background:var(--amber)}
.evb-main b{font-weight:500;color:var(--ink)}
.evb-sub{color:var(--ink3);font-size:11.5px}

/* ---------- F6 与上次对比 ---------- */
.evd-head{font-size:11.5px;color:var(--ink3);margin-bottom:8px}
.evd-row{display:flex;align-items:center;gap:10px;padding:5px 0;border-bottom:1px dashed var(--line)}
.evd-row:last-child{border-bottom:none}
.evd-k{font-size:12px;color:var(--ink2);flex:0 0 68px}
.evd-v{font-size:12px;color:var(--ink);font-family:ui-monospace,Menlo,monospace;flex:1}
.evd-v b{font-weight:500}
.evd-d{font-size:12px;font-weight:500;font-family:ui-monospace,Menlo,monospace}
.evd-d.bad{color:var(--red)}
.evd-d.good{color:var(--teal)}
.evd-d.flat{color:var(--ink3)}
.evd-first{font-size:12px;color:var(--ink2);line-height:1.65;padding:10px 12px;
  background:var(--teal-l);border:1px solid var(--teal-m);border-radius:8px}

/* ---------- F3 段级轨迹 ---------- */
.segsvg{width:100%;height:150px;display:block;background:#FAFAF8;
  border-radius:8px;border:1px solid var(--line2);margin-top:10px}
.segleg{display:flex;gap:16px;flex-wrap:wrap;font-size:11.5px;color:var(--ink2);margin-top:8px}
.segleg i{display:inline-block;width:14px;height:2px;margin-right:5px;vertical-align:middle}
.segstat{display:flex;gap:22px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:var(--ink2)}
.segstat b{color:var(--ink);font-weight:500;font-family:ui-monospace,Menlo,monospace}
.segnote{font-size:11.5px;color:var(--ink2);line-height:1.7;margin-top:10px;
  padding-top:10px;border-top:1px dashed var(--line2)}

@media(max-width:1100px){
  .impgrid,.trendwrap{flex-direction:column}
  .promptview.show{flex-direction:column}
  .sbmain{grid-template-columns:1fr}
  .labgrid{grid-template-columns:1fr}
}
@media(max-width:768px){
  .tabs{gap:2px;margin-left:6px}
  .tab{padding:5px 9px;font-size:12px}
  .tabsep{display:none}
  .sighead{flex-direction:column;align-items:flex-start}
  .sigbtns{width:100%}
  .sigbtns .pbtn{flex:1}
  .siginfo{font-size:10.5px}
  .segstat{gap:12px}
}
@media(max-width:768px){
  .evalbar{flex-wrap:wrap;gap:8px}
}
@media(max-width:480px){
  .tab{font-size:11.5px;padding:5px 7px}
  .sigcard{padding:10px 11px}
  .scrow{flex-direction:column;gap:2px}
  .sigfoot{gap:10px;font-size:11.5px}
  .enter{grid-template-columns:1fr}
}

/* ---------- 判定徽章：紧凑态（结论不再是页面的主角） ---------- */
.vbadge.compact{font-size:10.5px;font-weight:400;padding:2px 8px;border-radius:6px;
  margin:0 0 9px;gap:5px;opacity:.9;letter-spacing:.2px}
.vbadge.compact > span:first-child{font-size:9px;opacity:.8}

/* ---------- 回答排版：结论先行，细节折叠 ---------- */
.ahead{font-size:14.5px;font-weight:600;color:var(--ink);line-height:1.62;
  margin:0 0 9px;padding-left:10px;border-left:3px solid var(--purple-m)}
.ahead em{font-style:normal;color:var(--purple)}
.apoint{list-style:none;margin:0 0 9px;padding:0}
.apoint li{position:relative;padding:3px 0 3px 14px;font-size:13px;line-height:1.62;color:var(--ink2)}
.apoint li::before{content:"";position:absolute;left:3px;top:11px;width:4px;height:4px;border-radius:50%;background:var(--purple-m)}
.apoint li b{color:var(--ink);font-weight:600}
.afoot{font-size:11.5px;color:var(--ink3);line-height:1.62;margin:7px 0 0}
.amore{margin-top:9px;border-top:1px dashed var(--line2);padding-top:7px}
.amore summary{cursor:pointer;font-size:11.5px;color:var(--ink3);list-style:none;display:flex;align-items:center;gap:5px}
.amore summary::-webkit-details-marker{display:none}
.amore summary:hover{color:var(--purple)}
.amore .abody{margin-top:8px;font-size:12.5px;color:var(--ink2);line-height:1.7}
.abadge-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}

/* ---------- 账号管理浮层 ---------- */
.uname{display:inline-flex;align-items:center;border:none;background:transparent;font-family:inherit;
  font-size:12px;color:var(--ink2);cursor:pointer;padding:3px 6px;border-radius:7px}
.uname:hover{background:#F5F4F1;color:var(--purple)}
.uname .urole{font-size:9.5px;padding:1px 5px;border-radius:4px;background:#F1F0EC;
  color:var(--ink3);margin-right:5px;font-weight:400}
.uname .urole.adm{background:var(--purple-l);color:var(--purple)}
.acctgate{position:fixed;inset:0;z-index:90;background:rgba(28,26,36,.42);
  display:flex;align-items:flex-start;justify-content:center;padding:52px 18px 28px;overflow:auto}
.acctcard{width:100%;max-width:760px;background:#fff;border-radius:16px;
  box-shadow:0 24px 70px rgba(30,26,50,.22);padding:20px 22px 22px}
.accthead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.accthead h2{font-size:16px;font-weight:600;color:var(--ink);margin:0 0 3px}
.accthead p{font-size:11.5px;color:var(--ink3);margin:0}
.acctx{border:none;background:transparent;font-size:15px;color:var(--ink3);cursor:pointer;
  padding:2px 6px;border-radius:6px}
.acctx:hover{background:#F4F3F0;color:var(--ink)}
.accttabs{display:flex;align-items:center;gap:6px;margin:14px 0 12px;
  border-bottom:1px solid var(--line);padding-bottom:9px}
.accttab{border:1px solid transparent;background:transparent;font-family:inherit;font-size:12.5px;
  color:var(--ink3);padding:5px 11px;border-radius:8px;cursor:pointer}
.accttab:hover{color:var(--purple)}
.accttab.on{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple);font-weight:500}
.acctrole{margin-left:auto;font-size:11px;color:var(--ink3)}
.acctrole b{color:var(--ink2)}
.acctload{font-size:12.5px;color:var(--ink3);padding:26px 4px;text-align:center}
.acctgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}
.acctkv{background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:8px 10px}
.acctkv span{display:block;font-size:10.5px;color:var(--ink3);margin-bottom:2px}
.acctkv b{font-size:12.5px;color:var(--ink);font-weight:600}
.acctsec{font-size:12px;font-weight:600;color:var(--ink);margin:16px 0 8px;
  padding-left:8px;border-left:2px solid var(--purple-m)}
.acctnote{font-size:11.5px;color:var(--ink3);line-height:1.7;margin:6px 0 10px}
.acctnote b{color:var(--ink2)}
.acctform{display:flex;gap:7px;flex-wrap:wrap}
.acctform input,.acctform select{flex:1;min-width:118px;padding:7px 10px;font-family:inherit;
  font-size:12.5px;border:1px solid var(--line2);border-radius:8px;background:#fff;color:var(--ink)}
.acctform input:focus,.acctform select:focus{outline:none;border-color:var(--purple-m)}
.acbtn{padding:7px 14px;font-family:inherit;font-size:12.5px;border-radius:8px;cursor:pointer;
  border:1px solid var(--purple-m);background:var(--purple-l);color:var(--purple);font-weight:500}
.acbtn:hover{background:#EFE7FB}
.acbtn.ghost{background:#fff;border-color:var(--line2);color:var(--ink2);font-weight:400}
.acbtn.ghost:hover{border-color:var(--purple-m);color:var(--purple)}
.acbtn.danger{background:var(--red-l);border-color:var(--red-m);color:var(--red)}
.acbtn:disabled{opacity:.55;cursor:default}
.accttable{width:100%;border-collapse:collapse;font-size:12px}
.accttable th{text-align:left;font-weight:500;color:var(--ink3);font-size:11px;
  padding:6px 8px;border-bottom:1px solid var(--line2)}
.accttable td{padding:7px 8px;border-bottom:1px solid #F3F2EE;color:var(--ink2);vertical-align:middle}
.accttable tr.off td{opacity:.55}
td.acctops{white-space:nowrap}
td.acctops .acbtn{padding:3px 9px;font-size:11px;margin-right:4px}
.accttag{font-size:9.5px;background:var(--purple-l);color:var(--purple);
  padding:1px 5px;border-radius:4px;margin-left:4px}
.acctrole2{font-size:10.5px;padding:1px 6px;border-radius:5px;background:#F1F0EC;color:var(--ink2)}
.acctrole2.admin{background:var(--purple-l);color:var(--purple)}
.acctoff{color:var(--red);font-size:11px}
.acctdim{font-size:11px;color:var(--ink3)}
.acctwarn{font-size:10.5px;color:var(--red);margin-right:4px}
.acctmsg{margin:0 0 10px}
.acctmsg .am{font-size:12px;padding:7px 11px;border-radius:8px}
.acctmsg .am.ok{background:var(--teal-l);color:var(--teal)}
.acctmsg .am.bad{background:var(--red-l);color:var(--red)}
.auditlist{list-style:none;margin:0;padding:0;max-height:186px;overflow:auto}
.auditlist li{display:flex;gap:9px;font-size:11.5px;padding:5px 0;
  border-bottom:1px solid #F5F4F1;color:var(--ink2)}
.auditlist .at{color:var(--ink3);font-variant-numeric:tabular-nums;flex-shrink:0}
.auditlist .aa{color:var(--purple);flex-shrink:0}
.auditlist .au{color:var(--ink);font-weight:500;flex-shrink:0}
.auditlist .an{color:var(--ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:680px){
  .acctgrid{grid-template-columns:1fr 1fr}
  .acctgate{padding:20px 10px}
  .acctcard{padding:16px 14px}
  .accttable{font-size:11px}
}

/* ---------- 顶栏 6 项一行 ---------- */
/* 让顶栏高度自适应：万一窄到要换行，也不会把第二行裁掉 */
.topbar{min-height:56px;height:auto}
.brand{white-space:nowrap;min-width:0}
/* 页签整组靠左，「离线模式 / 数据仅存本地」两个徽章作为一组靠右 */
.modebadge{margin-left:auto}
.flowbadge{margin-left:0}
@media(max-width:1400px){
  .brand small{display:none}
  .tabs{margin-left:12px;gap:2px}
  .tab{padding:6px 10px;font-size:12px}
}
@media(max-width:1120px){
  .tab{padding:5px 8px;font-size:11.5px}
  .modebadge{font-size:11px;padding:4px 9px}
  .flowbadge{font-size:11px;padding:4px 9px;gap:5px}
}
''' + CSS_SENTINEL_END


CSS_SENTINEL_END = "/* ==== /EXT VIEW CSS ==== */"


def _intake_block():
    """仅状态自评视图块（用于向已有骨架增补）。"""
    return '''
<div class="main xview" id="viewIntake">
  <div class="xhead">
    <h2>状态自评 · 无数据用户的冷启动通道</h2>
    <p>没有脑电设备？没关系。答 15 道题（<b>每次题目按规则动态生成</b>，每维度 5 题），推断出疲劳 / 专注 / 压力三个维度的等级，生成自评档案——它和设备采集的档案走完全同一条判定链路。</p>
  </div>
  <div class="xbody" id="intakeBody"></div>
</div>
'''


def _kb_block():
    """仅知识库视图块（用于向已有骨架增补）。"""
    return '''
<div class="main xview" id="viewKb">
  <div class="xhead">
    <h2>知识库 · 方法论文档</h2>
    <p>系统的判断依据、指标释义与安全设计原则。全部内容离线内嵌，可现场查阅——评委问「凭什么这么判」，这里就是答案。</p>
  </div>
  <div class="xbody" id="kbBody"></div>
</div>
'''


# 增量视图登记：视图 id -> 生成函数。新增视图只需在此追加一行。
# 这样 ensure_views 能自动向「已有旧骨架」补齐缺失视图，无需改哨兵条件。
INCREMENTAL_VIEWS = [
    ("viewIntake", _intake_block, ".iqprogress"),
    ("viewKb",     _kb_block,     ".kbnav"),
]

# 全部扩展视图 id（不含 demo，demo 是骨架原生视图）
EXT_VIEW_IDS = ["viewPrompt", "viewIntake", "viewImport", "viewTrend",
                "viewTest", "viewPatrol", "viewPatrolCycle", "viewPatrolRules",
                "viewPatrolScience", "viewPatrolLog", "viewKb"]


def _strip_views(s):
    """幂等清理：把所有已存在的扩展视图块整段剥掉。

    历史遗留问题：骨架可能因多次全量注入而含重复视图（如两个 viewPrompt），
    导致界面出现重影、DOM id 冲突。重建时先统一剥离，再由 _views_html() 重新注入，
    保证「一份且仅一份」。
    以 `<div class="main ..." id="viewXxx">` 起，到下一个同级视图/modal/</body> 前止。
    """
    import re as _re
    for vid in EXT_VIEW_IDS:
        # 定位该视图块起点
        m = _re.search(r'<div class="main[^"]*" id="%s">' % vid, s)
        while m:
            start = m.start()
            # 找下一个同级锚点：任一扩展视图 / demo 视图 / modal / </body>
            anchors = [r'<div class="main[^"]*" id="viewDemo">',
                       r'<div class="modalwrap" id="modal">',
                       r'</body>']
            for other in EXT_VIEW_IDS:
                if other != vid:
                    anchors.append(r'<div class="main[^"]*" id="%s">' % other)
            nxt = None
            for a in anchors:
                am = _re.search(a, s[start + 1:])
                if am:
                    pos = start + 1 + am.start()
                    if nxt is None or pos < nxt:
                        nxt = pos
            if nxt is None:
                nxt = len(s)
            s = s[:start] + s[nxt:]
            m = _re.search(r'<div class="main[^"]*" id="%s">' % vid, s)
    return s


def ensure_views(s):
    """确保骨架包含全部扩展视图与样式（幂等）。

    统一策略：无论骨架处于何种历史状态，先剥离全部扩展视图块，再一次性全量注入。
    这样可同时修复「重复视图」与「缺失新视图」两类问题。
    """

    # 0) 顶栏补 modeBadge 挂载点（独立于视图，先做）
    if 'id="modeBadge"' not in s:
        s = s.replace(
            '  <div class="flowbadge" id="privacyBadge"',
            '  <span class="modebadge off" id="modeBadge">离线模式 · 本地引擎</span>\n'
            '  <div class="flowbadge" id="privacyBadge"',
            1
        )

    import re

    # 1) 剥离全部已存在的扩展视图块（修复重复 / 便于统一重注入）
    s = _strip_views(s)

    # 2) 替换顶部页签（兼容旧版只有 2 个页签的情况）
    #    注意：不能用 r'<div class="tabs"[\s\S]*?</div>\n' 这种非贪婪正则——
    #    菜单里一旦出现内层 <div>（例如分组标题 .moregroup），匹配会在那个
    #    </div> 处提前收尾，剩下的菜单项就漏到 .topbar 里变成顶栏按钮。
    #    这里改成「起点 + 已知结束标记」定位，整块替换。
    TABS_START = '  <div class="tabs" id="tabs">'
    TABS_END = '    </div>\n  </div>\n'
    i0 = s.find(TABS_START)
    if i0 >= 0:
        j0 = s.find(TABS_END, i0)
        if j0 > i0:
            s = s[:i0] + _tabs_html() + s[j0 + len(TABS_END):]
        else:
            raise SystemExit("tabs 块结束标记未找到，拒绝继续（避免产出错乱顶栏）")
    else:
        marker = '  <div class="flowbadge" id="privacyBadge"'
        s = s.replace(marker, _tabs_html() + marker, 1)

    # 3) demo 视图加 id
    if '<div class="main" id="viewDemo">' not in s:
        s = s.replace('<div class="main">', '<div class="main" id="viewDemo">', 1)

    # 4) 全量注入扩展视图（放在 modal 之前；无 modal 则放 </body> 前）
    views = _views_html()
    if '\n<div class="modalwrap" id="modal">' in s:
        s = s.replace('\n<div class="modalwrap" id="modal">',
                      views + '\n<div class="modalwrap" id="modal">', 1)
    else:
        s = s.replace("</body>", views + "\n</body>", 1)

    # 5) 样式微调（幂等）
    s = s.replace("max-height:280px;overflow-y:auto;", "max-height:340px;overflow-y:auto;")

    # 6) 规范化注入 CSS：先剥离旧的哨兵段（含首尾哨兵），再整段注入，
    #    保证任何历史状态下 CSS 都是「一份且仅一份」。
    if CSS_SENTINEL in s:
        a = s.find(CSS_SENTINEL)
        b = s.find(CSS_SENTINEL_END)
        if b > a:
            b += len(CSS_SENTINEL_END)
            s = s[:a] + s[b:]
    s = s.replace("</style>", _css() + "</style>", 1)
    return s


# 向后兼容旧名
def ensure_prompt_view(s, skel_path=None):
    return ensure_views(s)


if __name__ == "__main__":
    skel = os.path.join(ROOT, "skeleton.html")
    txt = io.open(skel, encoding="utf-8").read()
    out = ensure_views(txt)
    io.open(skel, "w", encoding="utf-8").write(out)
    print("views ensured, len:", len(out))
