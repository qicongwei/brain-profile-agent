# -*- coding: utf-8 -*-
"""
把 prompt_module.js 注入 engine.js：
1. 在 function boot(){ 之前插入整个提示词工程模块
2. 在 boot() 内 addMsg 首条消息之前插入 renderPromptView(); 调用
幂等：若已包含 SYSTEM_PROMPT 则跳过。
"""
import io, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
ENG = os.path.join(BASE, "engine.js")
MOD = os.path.join(BASE, "prompt_module.js")

def r(p):
    with io.open(p, "r", encoding="utf-8") as f:
        return f.read()

def w(p, s):
    with io.open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)

eng = r(ENG)
mod = r(MOD)

if "SYSTEM_PROMPT" in eng and "renderPromptView" in eng:
    print("ALREADY_INJECTED")
    sys.exit(0)

# 1) 插入模块
anchor = "function boot(){"
if anchor not in eng:
    print("ERROR: anchor 'function boot(){' not found")
    sys.exit(1)

eng = eng.replace(anchor, mod + "\n\n" + anchor, 1)

# 2) 在 boot 内插入 renderPromptView() 调用
#    精确锚定 boot 函数体：function boot(){ ... initChips(); renderPanel();
#    在 renderPanel(); 之后插入，确保位于 boot 内部
boot_anchor = "function boot(){"
bi = eng.index(boot_anchor)
rp = eng.index("renderPanel();", bi)
ins = rp + len("renderPanel();")
eng = eng[:ins] + "\n  renderPromptView();" + eng[ins:]

w(ENG, eng)
print("INJECTED ok, engine.js now %d chars" % len(eng))
