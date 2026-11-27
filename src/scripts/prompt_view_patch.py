# -*- coding: utf-8 -*-
"""确保骨架里存在「提示词工程」页签视图（幂等）。
供 rebuild_template.py 在生成骨架后调用，避免每次重建把视图冲掉。
只改 HTML/CSS，不涉及 script。
"""
import io, os

ROOT = os.path.dirname(os.path.abspath(__file__))


def ensure_prompt_view(s, skel_path=None):
    """s: 骨架 HTML 字符串。返回改造后的字符串（幂等）。"""
    if 'id="viewPrompt"' in s:
        # 视图已存在：仅做幂等的样式微调
        s = s.replace("max-height:280px;overflow-y:auto;", "max-height:340px;overflow-y:auto;")
        s = s.replace("font-size:11.5px;line-height:1.7;\n  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:12px",
                      "font-size:11.5px;line-height:1.75;\n  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:13px 14px")
        return s

    # ---------- 1. 顶部加页签 ----------
    old_top = '''  <div class="flowbadge" id="privacyBadge" title="点击查看隐私与伦理设计">
    <span class="dot"></span> 数据仅存本地 · 未上传云端
  </div>
</div>'''
    new_top = '''  <div class="tabs" id="tabs">
    <button class="tab active" data-view="demo">对话演示</button>
    <button class="tab" data-view="prompt">提示词工程</button>
  </div>
  <div class="flowbadge" id="privacyBadge" title="点击查看隐私与伦理设计">
    <span class="dot"></span> 数据仅存本地 · 未上传云端
  </div>
</div>'''
    if old_top in s:
        s = s.replace(old_top, new_top, 1)

    # ---------- 2. main 加 id ----------
    if '<div class="main" id="viewDemo">' not in s:
        s = s.replace('<div class="main">', '<div class="main" id="viewDemo">', 1)

    # ---------- 3. 插入视图 ----------
    PROMPT_VIEW = '''
<div class="main promptview" id="viewPrompt">

  <div class="pcol">
    <div class="card">
      <h3><span class="layer">P1</span> 内置系统提示词（System Prompt）</h3>
      <p class="pnote">这是「提示词工程」评分的核心：模型启动时注入的角色、规则与输出约束。下方为代码中真实生效的文本。</p>
      <pre class="code" id="sysPromptText"></pre>
      <div class="statline" id="sysPromptStat"></div>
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
    </div>
  </div>

</div>
'''
    marker = '\n<div class="modalwrap" id="modal">'
    if marker in s:
        s = s.replace(marker, PROMPT_VIEW + marker, 1)
    else:
        s = s.replace("</body>", PROMPT_VIEW + "\n</body>", 1)

    # ---------- 4. 样式 ----------
    CSS = '''
.tabs{display:flex;gap:4px;margin-left:20px}
.tab{
  padding:6px 14px;border-radius:8px;border:1px solid transparent;background:transparent;
  font-family:inherit;font-size:13px;color:var(--ink3);cursor:pointer;transition:all .15s;
}
.tab:hover{color:var(--purple)}
.tab.active{background:var(--purple-l);border-color:var(--purple-m);color:var(--purple);font-weight:500}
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
  width:100%;padding:9px;border:1px solid var(--purple-m);background:var(--purple-l);color:var(--purple);
  border-radius:9px;font-family:inherit;font-size:12.5px;font-weight:500;cursor:pointer;transition:all .15s;
}
.pbtn:hover{background:var(--purple);color:#fff;border-color:var(--purple)}
.piperesult{
  margin-top:10px;font-size:12px;color:var(--ink2);line-height:1.65;
  background:#FAFAF8;border:1px solid var(--line);border-radius:9px;padding:11px;display:none;
}
.piperesult.show{display:block}
.piperesult b{color:var(--purple);font-weight:500}
@media(max-width:900px){
  .promptview.show{flex-direction:column}
  .tabs{margin-left:10px}
}
'''
    s = s.replace("</style>", CSS + "</style>", 1)
    return s


if __name__ == "__main__":
    skel = io.path.join(ROOT, "skeleton.html")
    txt = io.open(skel, encoding="utf-8").read()
    out = ensure_prompt_view(txt)
    io.open(skel, "w", encoding="utf-8").write(out)
    print("prompt view ensured, len:", len(out))
