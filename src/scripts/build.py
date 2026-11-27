# -*- coding: utf-8 -*-
"""把 cohort.json 注入 HTML 模板的占位符，产出可离线运行的单文件网页。
用法: python build.py
输出: ../dist/index.html 以及 ../index.html
"""
import json, os, re, shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
COHORT = os.path.join(ROOT, "cohort.json")
TEMPLATE = os.path.join(ROOT, "..", "template.html")
OUT_DIR = os.path.join(ROOT, "..", "dist")
OUT_HTML = os.path.join(OUT_DIR, "index.html")

with open(COHORT, "r", encoding="utf-8") as f:
    pool = json.load(f)

with open(TEMPLATE, "r", encoding="utf-8") as f:
    html = f.read()

payload = json.dumps(pool, ensure_ascii=False, separators=(",", ":"))

if "/*__COHORT_DATA__*/" not in html:
    raise SystemExit("模板中未找到 /*__COHORT_DATA__*/ 占位符")

html = html.replace("/*__COHORT_DATA__*/", payload)

os.makedirs(OUT_DIR, exist_ok=True)
with open(OUT_HTML, "w", encoding="utf-8") as f:
    f.write(html)

# 同步一份到项目根，方便直接双击
root_html = os.path.join(ROOT, "..", "index.html")
with open(root_html, "w", encoding="utf-8") as f:
    f.write(html)

size_kb = round(len(html.encode("utf-8")) / 1024, 1)
print(f"构建完成: {OUT_HTML}  ({size_kb} KB)")
print(f"同步副本: {root_html}")
print(f"内嵌档案数: {pool['总数']}")
