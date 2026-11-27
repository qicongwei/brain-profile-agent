# -*- coding: utf-8 -*-
"""状态自检：构建产物完整性 / 外链审计 / 模块齐备 / 语法闭合"""
import os, re, sys, json, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

ROOT = r"C:\Users\i\WorkBuddy\2026-10-29-13-52-34"
IDX  = os.path.join(ROOT, "index.html")
SCR  = os.path.join(ROOT, "scripts")

def line(k, v):
    print("%-18s %s" % (k, v))

print("="*64)
print("  交付物状态自检")
print("="*64)

# 1) index.html
if not os.path.exists(IDX):
    print("!! index.html 缺失"); sys.exit(1)
s = open(IDX, encoding="utf-8").read()
line("index.html", "%.1f KB / %d chars" % (os.path.getsize(IDX)/1024.0, len(s)))

# 2) 外链审计（离线硬约束）
http = re.findall(r"https?://[^\s\"'<>)]+", s)
line("外链总数", len(http))
if http:
    from collections import Counter
    for u, c in Counter(http).most_common(12):
        print("    - %s  x%d" % (u[:88], c))
else:
    print("    ✓ 零外链，可断网双击运行")

# 3) 资源引用审计
line("<link href>",  len(re.findall(r"<link[^>]+href=", s)))
line("<script src>", len(re.findall(r"<script[^>]+src=", s)))
line("<img src>",    len(re.findall(r"<img[^>]+src=", s)))

# 4) 引擎模块是否全部内联
mods = ["engine.js","dialog_module.js","auth_module.js","admin_module.js","store_module.js","llm_module.js","llm_local_module.js","import_module.js","upload_module.js",
        "signal_module.js","intake_module.js","trend_module.js","rulelab_module.js","plan_module.js","eval_module.js","test_panel_module.js","patrol_module.js","kb_module.js"]
print("-"*64)
line("模块内联", "")
missing = []
for m in mods:
    p = os.path.join(SCR, m)
    if not os.path.exists(p):
        missing.append(m); print("    !! 缺失 %s" % m); continue
    src = open(p, encoding="utf-8").read()
    # 关键符号抽查
    keys = {
        "engine.js":            ["function boot","switchView","initTabs","function judge","function scoreIntent","activeRecord","verdictBadge","renderNative","stripHtml"],
        "dialog_module.js":     ["DLG_RULES","dialogAnswer","dialogFallback","isOffTopic","statusTable"],
        "admin_module.js":      ["showAccountConsole","renderAccountConsole","_acctAdminHtml","_acctSelfHtml","authIsAdmin"],
        "store_module.js":      ["loadPool","savePool","allRecords","addRecords","removeRecord","restoreDefaults","selectRecord"],
        "signal_module.js":     ["SIG_SAMPLE","hexToSamples","detrendLinear","hanningWin","dftPower","bandPercent","analyzeSignal","renderSigView","runSignal"],
        "rulelab_module.js":    ["LAB_FAT_DEFAULT","labLevel","labJudge","labCompute","updateRuleLab","renderRuleLab","resetRuleLab"],
        "plan_module.js":       ["PLAN_TASKS","TRAIT_FIT","parsePlan","evaluatePlan","revisePlan","renderPlanConfirm","runPlanReview"],
        "eval_module.js":       ["Q_POOL","Q_SLOT","Q_BRANCH","buildQuestionnaire","ensureQuestions","renderEvalBar","renderEvalDelta","latestSelfRecord"],
        "llm_module.js":        ["LLM_CONFIG","LLM_PRESETS","async function reason","runOffline","renderModeSwitch"],
        "import_module.js":     ["parseEEGInput","normalizeMetrics","makeProvisionalRecord","renderImportView","renderPoolList","nativeFromDerived"],
        "upload_module.js":     ["parseDataFile","handleUpload","readXlsxGrid","unzip","assignUserIds"],
        "intake_module.js":     ["INTAKE_QUESTIONS","scoreIntake","probeIntake","makeSelfRecord","renderIntakeView","runIntake"],
        "trend_module.js":      ["ZONES","zoneOf","renderTrendView"],
        "test_panel_module.js": ["TEST_CASES","runAllTests","renderTestView"],
        "patrol_module.js":     ["PROACTIVE","PATROL_RULES","PATROL_SCIENCE","PATROL_PAGES","patrolOnce","startPatrol","renderPatrolView","renderPatrolCycleView","renderPatrolRulesView","renderPatrolScienceView","renderPatrolLogView","patrolDelLog","initPatrolSubs"],
        "kb_module.js":         ["KB_DOCS","KB_CONTENT","renderKbView"],
        "auth_module.js":       ["const AUTH","_deriveKeys","authRegister","authLogin","vaultWrite","startApp"],
        "llm_local_module.js":  ["LOCAL_LLM","loadLocalModel","buildLocalPrompt","localGenerate","validateLocalOutput","verdictConflict","reasonLocal"],
    }.get(m, [])
    miss = [k for k in keys if k not in src]
    line("  "+m, "%.1f KB %s" % (len(src)/1024.0, "OK" if not miss else ("MISSING "+",".join(miss))))
    if miss: missing.append(m)

# 5) bootstrap 段是否存在且在最末
print("-"*64)
boot_hits = re.findall(r"/\*\s*=+\s*bootstrap\s*=+\s*\*/", s)
line("bootstrap 段", len(boot_hits))
tail = s[-4000:]
line("启动调用在尾部", "是" if re.search(r"(boot|startApp)\(\)\s*;", tail) else "否")

# 6) TDZ 风险：启动调用位置 vs 各模块 const 声明位置
#    启动入口现在是 startApp()（先登录再 boot），所以锚点取 bootstrap 段本身
idx_boot = s.rfind("/* ===== bootstrap ===== */")
if idx_boot < 0:
    idx_boot = s.rfind("boot();")
consts = {}
for name, marker in [("PROACTIVE","const PROACTIVE"),("SAMPLE_IMPORT","const SAMPLE_IMPORT"),
                     ("tempRecord","let tempRecord"),("ZONES","const ZONES"),
                     ("TEST_CASES","const TEST_CASES"),("PATROL_RULES","const PATROL_RULES"),
                     ("INTAKE_QUESTIONS","const INTAKE_QUESTIONS"),("INTAKE_PROBES","const INTAKE_PROBES")]:
    j = s.find(marker)
    consts[name] = j
bad = {k:v for k,v in consts.items() if v >= 0 and v > idx_boot}
line("启动段偏移", idx_boot)
line("TDZ 违例", "无" if not bad else "!!! "+str(bad))

# 7) 关键 DOM id 与视图
print("-"*64)
for vid in ["view-enroll","view-demo","view-prompt","view-import","view-trend","view-test","view-patrol","view-chat"]:
    pass
ids = ["tabs","msgs","inp","importBody","intakeBody","trendBody","testBody","patrolBody",
       "patrolCycleBody","patrolRulesBody","patrolScienceBody","patrolLogBody","kbBody","modeBadge"]
line("关键 DOM id", ", ".join("%s=%s" % (i, "有" if ('id="%s"'%i) in s else "无") for i in ids))
views = ["viewDemo","viewPrompt","viewIntake","viewImport","viewTrend","viewTest",
         "viewPatrol","viewPatrolCycle","viewPatrolRules","viewPatrolScience","viewPatrolLog","viewKb"]
line("视图容器", "%d/%d 有: %s" % (sum(1 for v in views if ('id="%s"'%v) in s), len(views),
     ",".join(v for v in views if ('id="%s"'%v) in s)))
tabs = re.findall(r'data-view="([A-Za-z\-]+)"', s)
line("注册 tab", "%d 个: %s" % (len(set(tabs)), ",".join(sorted(set(tabs)))))
# 视图重复检查（防历史脏数据复发）
dup = {v: s.count('id="%s"' % v) for v in views if s.count('id="%s"' % v) > 1}
line("视图重复", "无" if not dup else "!!! "+str(dup))

# 8) 语法验证：用 node 直接 parse 引擎载荷（比括号计数可靠）
print("-"*64)
js_blocks = re.findall(r"<script>([\s\S]*?)</script>", s)
line("JS 块数", len(js_blocks))
import subprocess, tempfile
NODE = r"C:\Users\i\.workbuddy\binaries\node\versions\22.22.2-3\node.exe"
ok_all = True
for i, blk in enumerate(js_blocks):
    tf = tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8")
    tf.write(blk); tf.close()
    try:
        r = subprocess.run([NODE, "--check", tf.name], capture_output=True, text=True, encoding="utf-8")
        st = "OK" if r.returncode == 0 else "!! 语法错误"
        if r.returncode != 0:
            ok_all = False
            print("    blk%d err: %s" % (i, (r.stderr or "").strip().splitlines()[:3]))
    except FileNotFoundError:
        st = "(node 不可用，跳过)"
    line("  语法 blk%d" % i, "%d chars  %s" % (len(blk), st))
    os.unlink(tf.name)

print("="*64)
print("结论: " + ("全部通过" if not missing and not bad and ok_all else "存在问题，见上方 !! 标记"))
print("="*64)
