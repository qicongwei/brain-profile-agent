# -*- coding: utf-8 -*-
"""
生成参赛提交包（zip）。

结构（一个包同时支持两种用法）：
  脑力画像/
    启动.bat          ← 双击它：起本地服务，启用本地大模型
    serve.ps1
    index.html        ← 也可以直接双击：纯单文件，规则引擎全功能
    vendor/           ← transformers.js + ONNX Runtime（约 32 MB）
    models/           ← Qwen2.5 权重（0.5B / 1.5B）
    作品说明文档.md / README.md / 截图/ / src/

压缩策略：
  .onnx / .wasm 已经是压缩过的二进制，再 deflate 一遍纯属浪费时间，
  所以对它们用 ZIP_STORED（不压缩），其余文本仍用压缩。

排除：含姓名与电话的原始报告全文（data/vendor_report_text.txt、data/report_text/）。
"""
import os
import zipfile

ROOT = r"C:\Users\i\WorkBuddy\2026-10-29-13-52-34"
OUT = os.path.join(ROOT, "脑力画像_星光杯_提交包.zip")
TOP = "脑力画像"

TOP_FILES = ["index.html", "作品说明文档.md", "README.md", "启动.bat", "serve.ps1"]

SHOTS = [
    ("n1_home.png",        "01_首屏入口.png"),
    ("n2_signal.png",      "02_信号解剖台.png"),
    ("n3_sandbox.png",     "03_判定沙盘.png"),
    ("n4_segtrack.png",    "04_段级轨迹.png"),
    ("n5_rulelab.png",     "05_规则实验台.png"),
    ("p1_confirm.png",     "06_计划确认卡.png"),
    ("p2_review.png",      "07_计划评审结果.png"),
    ("e1_evalbar.png",     "08_首屏评估状态条.png"),
    ("e2_questions.png",   "09_动态问卷.png"),
    ("e4_second.png",      "10_跨次对比.png"),
    ("l1_local_chat.png",  "11_本地大模型对话.png"),
    ("a1_authgate.png",    "12_登录页.png"),
    ("a2_logged_in.png",   "13_登录后的顶栏账号.png"),
    ("m1_metric_cards.png","14_指标卡与公式标注.png"),
    ("m2_kb_metrics.png",  "15_指标依据与文献.png"),
    ("k1_patrol_overview.png","16_巡检总览.png"),
    ("k2_patrol_cycle.png",   "17_巡检周期.png"),
    ("k3_patrol_rules.png",   "18_巡检触发条件.png"),
    ("k4_patrol_science.png", "19_巡检科学依据.png"),
    ("k5_patrol_log.png",     "20_巡检日志.png"),
    ("k0_tab_row.png",        "21_顶栏六项一行.png"),
]

SKIP_SCRIPT = {
    "_fft_probe.json", "_fft_verify.js", "_sample_hex.txt",
    "skeleton.html", "browser_check.js", "browser_check_cdp.js",
    "fetch_q4.py",
}

DATA_KEEP = ["real_eeg.json", "real_reports.json", "schema.json"]

# 这些扩展名不压缩
STORED_EXT = {".onnx", ".wasm", ".data", ".bin"}

added = []


def add(zf, src, arc):
    if not os.path.exists(src):
        print("  [缺失]", src)
        return
    ext = os.path.splitext(src)[1].lower()
    ct = zipfile.ZIP_STORED if ext in STORED_EXT else zipfile.ZIP_DEFLATED
    zf.write(src, arc, compress_type=ct)
    added.append((src, arc, ct == zipfile.ZIP_STORED))


with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for f in TOP_FILES:
        add(zf, os.path.join(ROOT, f), "%s/%s" % (TOP, f))

    for src_name, arc_name in SHOTS:
        add(zf, os.path.join(ROOT, "shots", src_name), "%s/截图/%s" % (TOP, arc_name))

    for root, dirs, files in os.walk(os.path.join(ROOT, "vendor")):
        for f in sorted(files):
            p = os.path.join(root, f)
            rel = os.path.relpath(p, ROOT).replace("\\", "/")
            add(zf, p, "%s/%s" % (TOP, rel))

    for root, dirs, files in os.walk(os.path.join(ROOT, "models")):
        for f in sorted(files):
            if ".part" in f:
                continue
            p = os.path.join(root, f)
            rel = os.path.relpath(p, ROOT).replace("\\", "/")
            add(zf, p, "%s/%s" % (TOP, rel))

    sdir = os.path.join(ROOT, "scripts")
    for f in sorted(os.listdir(sdir)):
        if f in SKIP_SCRIPT or f.startswith("__pycache__") or f.startswith("_"):
            continue
        if not f.lower().endswith((".js", ".py", ".json", ".html")):
            continue
        add(zf, os.path.join(sdir, f), "%s/src/scripts/%s" % (TOP, f))

    ddir = os.path.join(ROOT, "data")
    for f in DATA_KEEP:
        add(zf, os.path.join(ddir, f), "%s/src/data/%s" % (TOP, f))

size = os.path.getsize(OUT)
total = sum(os.path.getsize(s) for s, _, _ in added)

print()
print("=" * 66)
print("已生成:", OUT)
print("包体: %.2f MB  |  原始: %.2f MB  |  文件数: %d" % (size / 1048576, total / 1048576, len(added)))
print("=" * 66)

groups = {}
for src, arc, stored in added:
    key = arc.replace(TOP + "/", "").split("/")[0]
    g = groups.setdefault(key, [0, 0])
    g[0] += 1
    g[1] += os.path.getsize(src)
for k, (n, sz) in sorted(groups.items(), key=lambda x: -x[1][1]):
    print("  %-14s %3d 个  %8.2f MB" % (k, n, sz / 1048576))
