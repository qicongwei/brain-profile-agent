# -*- coding: utf-8 -*-
"""从当前 template.html 中提取 HTML 骨架（去掉所有 script 内容），
重建为干净的模板：骨架 + 数据块 + 引擎块（含全部扩展模块）。幂等可重复执行。
"""
import io, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
TPL = os.path.join(ROOT, "..", "template.html")
SKEL = os.path.join(ROOT, "skeleton.html")

# 注意装配顺序：模块之间只依赖函数声明（提升），但常量有先后依赖，按此序安全
ENGINE_FILES = [
    "engine.js",           # 核心：STATE / FEATURES / judge / POOL / 渲染 / boot
    "dialog_module.js",    # 对话编排层（指标问答 / 知识解答 / 建议 / 寒暄 / 追问）
    "auth_module.js",      # 账号 + 本地加密存储（必须在 store 之前：store 要 typeof AUTH）
    "admin_module.js",     # 账号管理控制台（依赖 auth 的账号/审计接口）
    "store_module.js",     # 档案池管理 + 加密持久化
    "llm_module.js",       # 双模态推理层（依赖 SYSTEM_PROMPT / judge / mdToHtml）
    "llm_local_module.js", # 本地大模型层（浏览器内推理，只负责表达）
    "import_module.js",    # 数据管理（依赖 scoreIntent / judge / addMsg / toLevel / THRESHOLDS）
    "upload_module.js",    # 文件上传解析（依赖 FIELD_ALIASES / normalizeMetrics / makeProvisionalRecord）
    "signal_module.js",    # F1 信号解剖台（纯 JS DFT，零依赖）
    "eval_module.js",      # F6 动态状态评估（题库 + 出题规则 + 首屏状态条 + 跨次对比）
    "intake_module.js",    # 状态自评（依赖 toLevel / THRESHOLDS / judge / addMsg / renderedTempRecord）
    "trend_module.js",     # 状态趋势（依赖 currentSubj / renderPanel）
    "rulelab_module.js",   # F4 规则实验台（依赖 judge / allRecords）
    "plan_module.js",      # F5 学习计划评审（依赖 activeRecord / addMsg / STATE）
    "test_panel_module.js",# 测试面板（依赖 scoreIntent / judge / STATE）
    "patrol_module.js",    # 主动巡检（依赖 addMsg / currentSubj / tempRecord）
    "kb_module.js",        # 知识库（纯静态内容 + 渲染，无外部依赖）
]

def read(p):
    return io.open(p, encoding="utf-8").read()

def write(p, s):
    io.open(p, "w", encoding="utf-8", newline="\n").write(s)

# ---------- 1. 提取骨架 ----------
s = read(TPL)
skeleton = re.sub(r"<script>[\s\S]*?</script>\s*", "", s)

skeleton = skeleton.rstrip()
if not skeleton.endswith("</html>"):
    if not skeleton.endswith("</body>"):
        skeleton += "\n</body>\n</html>"
    else:
        skeleton += "\n</html>"

# ---------- 2. 幂等补丁：全部扩展视图 ----------
try:
    from view_patch import ensure_views
    skeleton = ensure_views(skeleton)
except Exception as e:
    print("[warn] view patch skipped:", e)
    # 回退到旧补丁（若存在）
    try:
        from prompt_view_patch import ensure_prompt_view
        skeleton = ensure_prompt_view(skeleton)
    except Exception as e2:
        print("[warn] prompt view patch skipped:", e2)

# ---------- 3. 其他幂等样式微调 ----------
def _tweak(s):
    # Hex 溯源框：整行完整显示，不用渐隐遮罩切断字符
    s = s.replace(
        "  max-height:78px;overflow:hidden;line-height:1.55;word-break:break-all;\n"
        "  -webkit-mask-image:linear-gradient(180deg,#000 55%,transparent);\n"
        "  mask-image:linear-gradient(180deg,#000 55%,transparent);",
        "  max-height:86px;overflow:hidden;line-height:1.6;word-break:break-all;"
    )
    return s
skeleton = _tweak(skeleton)
write(SKEL, skeleton)

# ---------- 4. 拼接引擎 ----------
parts = []
for f in ENGINE_FILES:
    p = os.path.join(ROOT, f)
    if not os.path.exists(p):
        print("[warn] missing engine file:", f)
        continue
    # 去掉各模块里遗留的 boot() 立即调用，统一在最后启动（规避 const 的 TDZ）
    src = read(p).strip()
    src = re.sub(r'^boot\(\);?\s*$', '', src, flags=re.M)
    parts.append("/* ===== %s ===== */\n%s" % (f, src))

# 所有模块定义完毕后统一启动
parts.append("/* ===== bootstrap ===== */\n/* 先过登录/注册，解锁数据后再 boot()；\n   没有账号时 boot 不会执行，页面停在登录遮罩上。 */\nstartApp();")
engine = "\n\n".join(parts)

data_block = """<script>
const COHORT_PAYLOAD = /*__COHORT_DATA__*/;
const RECORDS = (COHORT_PAYLOAD && COHORT_PAYLOAD.\u6863\u6848) || [];
let currentSubj = RECORDS[0];
let coachEnabled = true;
</script>"""

engine_block = "<script>\n" + engine + "\n</script>"
out = skeleton.replace("</body>", data_block + "\n" + engine_block + "\n</body>")

write(TPL, out)
print("模板重建完成")
print("骨架:", len(skeleton), "字符 ->", SKEL)
print("引擎模块:", len(ENGINE_FILES), "个 |", ", ".join(ENGINE_FILES))
print("模板总长:", len(out))
blocks = re.findall(r"<script>([\s\S]*?)</script>", out)
print("script 块数:", len(blocks), "| 各块长度:", [len(b) for b in blocks])
