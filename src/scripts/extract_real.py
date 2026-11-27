# -*- coding: utf-8 -*-
"""从厂商脑象图测评报告中提取结构化字段（7 份）。"""
import io, os, re, json, sys

from pypdf import PdfReader

DIR = r"C:\Users\i\Desktop\新建文件夹\AI 比赛"
OUT = r"C:\Users\i\WorkBuddy\2026-10-29-13-52-34\data\real_reports.json"
TXTDIR = r"C:\Users\i\WorkBuddy\2026-10-29-13-52-34\data\report_text"

os.makedirs(TXTDIR, exist_ok=True)

FILES = [
    "SUBJ-01_SUBJ-01.pdf",
    "SUBJ-02_SUBJ-02.pdf",
    "SUBJ-03_SUBJ-03.pdf",
    "SUBJ-04_SUBJ-04.pdf",
    "SUBJ-05_SUBJ-05.pdf",
    "SUBJ-06_SUBJ-06.pdf",
    "SUBJ-07_SUBJ-07.pdf",
]

REGIONS = ["左前", "左中", "左后", "右前", "右中", "右后"]
THINK = ["逆向", "抽象", "线性", "形象", "直觉", "定向", "创新", "逻辑", "发散", "聚合"]


def full_text(path):
    r = PdfReader(path)
    return "\n".join((p.extract_text() or "") for p in r.pages)


def grab(pat, text, g=1, flags=0):
    m = re.search(pat, text, flags)
    return m.group(g).strip() if m else None


def parse_one(fname):
    path = os.path.join(DIR, fname)
    t = full_text(path)
    io.open(os.path.join(TXTDIR, fname.replace(".pdf", ".txt")), "w", encoding="utf-8").write(t)

    rec = {"文件": fname, "文本长度": len(t)}

    rec["ID"] = grab(r"ID\s*(\d{10,})", t)
    rec["姓名"] = grab(r"姓\s*名\s*([^\s\n]{2,4})", t)
    rec["性别"] = grab(r"性\s*别\s*([男女])", t)
    rec["出生日期"] = grab(r"出生日期\s*([\d.]{6,12})", t)
    rec["年级"] = grab(r"年\s*级\s*([^\s\n]{1,6})", t)

    # 关键等级指标
    rec["脑疲劳度"] = grab(r"脑疲劳度[：:]\s*([^\s\n★]{1,4})", t)
    rec["情绪状态"] = grab(r"情绪状态[：:]\s*([^\s\n★]{1,4})", t)
    rec["脑力指数"] = grab(r"脑力指数[：:\s]*([\d]+\.?\d*)", t)
    rec["脑区均衡度"] = grab(r"脑区均衡度[：:\s]*([\d]+\.?\d*)", t)

    # 6 脑区分值
    regions = {}
    for r in REGIONS:
        v = grab(r"%s[^\d\n]{0,6}([\d]+\.?\d*)" % r, t)
        if v:
            try: regions[r] = float(v)
            except: pass
    rec["脑区分值"] = regions

    # 思维类型 10 项（图上为散落数字，按图表阅读顺序捕获）
    seg = t
    nums = re.findall(r"(?<![\d.])(\d{1,2}\.\d{2})(?![\d])", seg)
    rec["_所有小数"] = nums

    # 脑象图图例结构
    legend = {}
    for name in ["内方型", "莲花型", "隧道型", "列阵型", "鹰目型", "雷达型",
                 "奇异型", "类似型", "类方型", "类莲型", "简洁型", "虚心型", "其他型"]:
        m = re.search(r"%s\s+(\d+)\s" % name, t)
        if m: legend[name] = int(m.group(1))
    rec["图例结构"] = legend

    return rec


out = []
for f in FILES:
    try:
        out.append(parse_one(f))
        print("OK  ", f)
    except Exception as e:
        print("FAIL", f, e)

io.open(OUT, "w", encoding="utf-8").write(json.dumps(out, ensure_ascii=False, indent=1))
print()
for r in out:
    print("=" * 70)
    print(r["文件"])
    print("  姓名:", r["姓名"], "| 性别:", r["性别"], "| 出生:", r["出生日期"], "| 年级:", r["年级"])
    print("  脑疲劳度:", r["脑疲劳度"], "| 情绪状态:", r["情绪状态"])
    print("  脑力指数:", r["脑力指数"], "| 脑区均衡度:", r["脑区均衡度"])
    print("  6 脑区:", r["脑区分值"])
    print("  图例:", r["图例结构"])
print()
print("输出:", OUT)
