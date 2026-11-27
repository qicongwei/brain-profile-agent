# -*- coding: utf-8 -*-
"""用 7 份真实报告 + 7 份真实原始信号，生成参与比赛的档案池（替换原 120 份占位档案）。

数据来源
  · 原生轨 ← 厂商报告 PDF（等级 / 脑力指数 / 脑区均衡度 / 6 脑区分值 / 图例结构）
  · 频段   ← 原始信号 .xls 实测（去均值 + 汉宁窗 FFT，采样率实测 170.6 Hz）
  · 派生轨 ← 由「报告等级定区间 + 实测频段/均衡度定位置」合成，可溯源、不臆造
"""
import io, os, json

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "..", "data")

reports = json.load(io.open(os.path.join(DATA, "real_reports.json"), encoding="utf-8"))
eegs    = json.load(io.open(os.path.join(DATA, "real_eeg.json"), encoding="utf-8"))

NAME2FILE = {
    "SUBJ-01": "SUBJ-01_SUBJ-01.pdf",
    "SUBJ-02": "SUBJ-02_SUBJ-02.pdf",
    "SUBJ-03": "SUBJ-03_SUBJ-03.pdf",
    "SUBJ-04": "SUBJ-04_SUBJ-04.pdf",
    "SUBJ-05": "SUBJ-05_SUBJ-05.pdf",
    "SUBJ-06": "SUBJ-06_SUBJ-06.pdf",
    "SUBJ-07": "SUBJ-07_SUBJ-07.pdf",
}
RANK = ["SUBJ-01", "SUBJ-02", "SUBJ-03", "SUBJ-04", "SUBJ-05", "SUBJ-06", "SUBJ-07"]

# 指标由独立的、可审计的模块计算：公式、文献、归一方式都在那个文件里
import metrics_science as MS

_SUBS = {n: MS.compute_subject(eegs[n]) for n in RANK}
NORM, NORM_DIAG = MS.normalize_across(_SUBS)

# 姓名显示：被试数据由用户提供并授权使用，按用户要求显示真实全名。
# 若要改回遮蔽（SUBJ-01 → 王*硕），把这里改成 True 再重跑。
MASK_NAMES = False


def mask(n):
    if not MASK_NAMES or len(n) < 2:
        return n
    if len(n) == 2:
        return n[0] + "*"
    return n[0] + "*" * (len(n) - 2) + n[-1]

LEV_FAT  = {"优秀": "低", "良好": "中", "一般": "高"}
LEV_STR  = {"优秀": "低", "良好": "中", "一般": "高"}
FAT_BAND = {"低": (12, 38), "中": (41, 62), "高": (66, 92)}
STR_BAND = {"低": (12, 34), "中": (37, 58), "高": (62, 88)}


def by_name(lst):
    return {r["姓名"]: r for r in lst if r.get("姓名")}


R = by_name(reports)

# 一致性检验：拿厂商报告等级当外部效标，看我们的指标方向对不对
CONSISTENCY = MS.consistency_report(
    RANK, {n: _SUBS[n]["整体原始值"] for n in RANK}, R)


def pos_in_band(band, t):
    lo, hi = band
    return int(round(lo + (hi - lo) * t))


def norm(vals):
    """把一组数映射到 0..1（只有一个值时取 0.5）"""
    vmin, vmax = min(vals), max(vals)
    if vmax - vmin < 1e-9:
        return [0.5] * len(vals)
    return [(v - vmin) / (vmax - vmin) for v in vals]


# ---- 计算每个受试者的驱动量 ----
slow, bal = {}, {}
for n in RANK:
    bp = eegs[n]["相对频段功率"]
    slow[n] = bp.get("Delta", 0) + bp.get("Theta", 0)
    bal[n] = float(R[n]["脑区均衡度"] or 0)

fat_lv = {n: LEV_FAT.get(R[n]["脑疲劳度"], "中") for n in RANK}
str_lv = {n: LEV_STR.get(R[n]["情绪状态"], "中") for n in RANK}


def positions(levels, driver):
    """按同一等级分组，在组内按驱动量排序 → 组内位置 0..1"""
    out = {}
    for lv in set(levels.values()):
        group = [n for n in RANK if levels[n] == lv]
        t = norm([driver[n] for n in group])
        for n, tt in zip(group, t):
            out[n] = tt
    return out


fat_pos = positions(fat_lv, slow)   # 慢波越多 → 疲劳越靠上
str_pos = positions(str_lv, bal)    # 脑区越不均衡 → 压力越靠上

records = []
for i, n in enumerate(RANK, 1):
    r = R[n]
    e = eegs[n]
    bp = e["相对频段功率"]

    regions = r["脑区分值"]
    hi = max(regions, key=regions.get) if regions else "—"
    lo = min(regions, key=regions.get) if regions else "—"

    # 神经特质：用三频段在所有被试中的**相对位置**判定，
    # 而不是取绝对值最大——δ 被排除后 β 普遍最高，取最大值会让所有人都成同一型
    band3 = {k: bp.get(k, 0) for k in ["Alpha", "Theta", "Beta"]}
    z3 = {}
    for k in band3:
        col = [eegs[m]["相对频段功率"].get(k, 0) for m in RANK]
        mu, sd = MS._stats(col)
        z3[k] = (band3[k] - mu) / sd
    top = max(z3, key=z3.get)
    # 若三者差距都很小（都接近 0），判均衡
    if max(z3.values()) - min(z3.values()) < 0.35:
        neuro = "全脑均衡型"
    else:
        # 名称沿用 Beta/Alpha/Theta 主导型：下游的学习计划、时段建议都按这套名称分支，
        # 判据从「绝对值最大」改成「相对全体最突出」，名称不变
        trait_map = {"Beta": "Beta主导型", "Alpha": "Alpha主导型", "Theta": "Theta主导型"}
        neuro = trait_map.get(top, "均衡型")

    # ---- 派生轨：完全由四频段算出，不再抄报告的脑力指数 ----
    fat_f = NORM["fatigue"][n]["score"]     # θ/β
    foc_f = NORM["focus"][n]["score"]       # β/(α+θ)，Pope 参与度指数
    aro_f = NORM["arousal"][n]["score"]     # β/α
    fatigue = int(round(fat_f))
    focus   = int(round(foc_f))
    stress  = int(round(aro_f))
    # 放松 = 唤醒的补。这不是独立测量，会在「指标依据」里标明
    relax   = int(round(100 - aro_f))

    # 采集日期取自报告文件名前缀 (YYYYMMDD...)
    fn = NAME2FILE[n]
    date = "%s-%s-%s" % (fn[0:4], fn[4:6], fn[6:8])

    records.append({
        "档案编号": "SUBJ-%02d" % i,
        "姓名": mask(n),
        "采集日期": date,
        "采集时段": "上午",
        "性别": r["性别"] or "—",
        "年龄段": "18-22",
        "原始数据指针": {
            "文件": e["文件"],
            "点位": e["通道"],
            "采样率": "%sHz" % e["采样率"],
            "段数": e["段数"],
            "时长": "%.0f 秒" % e["总时长秒"],
        },
        # ---------------- 原生轨：厂商报告 ----------------
        "原生指标": {
            "脑疲劳度": r["脑疲劳度"] or "—",
            "情绪状态": r["情绪状态"] or "—",
            "脑力指数": float(r["脑力指数"] or 0),
            "脑区均衡度": float(r["脑区均衡度"] or 0),
            "脑区分值": regions,
            "优势脑区": hi,
            "弱势脑区": lo,
            "图例结构": r["图例结构"],
            "_来源": "厂商脑象图测评报告（原样字段）",
        },
        # ---------------- 实测轨：原始信号 ----------------
        "实测频段": {
            "Delta": bp.get("Delta", 0),
            "Theta": bp.get("Theta", 0),
            "Alpha": bp.get("Alpha", 0),
            "Beta": bp.get("Beta", 0),
            "_来源": "原始信号 FFT 实测（170.6Hz × 16 通道 × %d 段）" % e["段数"],
        },
        # ---------------- 段级序列：同一次采集内的时间分辨率 ----------------
        "段级序列": e.get("段级序列", []),
        # ---------------- 指标依据：公式 / 文献 / 基线 / 数据质量 ----------------
        "指标依据": {
            "公式": {
                "疲劳度": MS.SPEC["fatigue"]["formula"],
                "专注潜能": MS.SPEC["focus"]["formula"],
                "压力指数": MS.SPEC["stress"]["formula"] if "stress" in MS.SPEC else MS.SPEC["arousal"]["formula"],
            },
            "公式含义": {
                "疲劳度": MS.SPEC["fatigue"]["formula_cn"],
                "专注潜能": MS.SPEC["focus"]["formula_cn"],
                "压力指数": MS.SPEC["arousal"]["formula_cn"],
            },
            "个体基线": _SUBS[n]["基线"],
            "段级归一值": _SUBS[n]["段级"],
            "数据质量": _SUBS[n]["数据质量"],
            "放松指数说明": "由唤醒水平取补（100 − 压力指数）得到，不是独立测量",
        },
        # ---------------- 派生轨：判定引擎使用 ----------------
        "厂商指标": {
            "疲劳度": fatigue,
            "专注潜能": focus,
            "放松指数": relax,
            "压力指数": stress,
            "Alpha能量": bp.get("Alpha", 0),
            "Beta能量": bp.get("Beta", 0),
            "Theta能量": bp.get("Theta", 0),
            "Delta能量": bp.get("Delta", 0),
            "Alpha_Beta比": round(bp.get("Alpha", 0) / bp.get("Beta", 1) or 0, 2),
        },
        "语义标签": {
            "神经特质": neuro,
            # 等级由本系统算出的分数推得（阈值与 THRESHOLDS 同口径）
            "疲劳等级": "高" if fatigue >= 65 else ("低" if fatigue < 40 else "中"),
            # 阈值必须与 rulelab_module 的 labLevel 一致（专注高 ≥75、低 <50），
            # 否则沙盘在默认阈值下会显示「凭空发生变化」
            "专注等级": "高" if focus >= 75 else ("低" if focus < 50 else "中"),
            "压力等级": "高" if stress >= 65 else ("低" if stress < 40 else "中"),
            # 厂商报告给出的等级原样保留，供一致性对照（不是判定输入）
            "报告等级": {
                "脑疲劳度": fat_lv[n],
                "情绪状态": str_lv[n],
            },
        },
    })

pool = {
    "生成说明": "真实数据集：7 名被试的脑象图测评报告（原生轨）+ 原始脑电信号（实测频段）。"
                "派生轨由公开文献公式从四频段直接算出，不抄报告数值；报告等级仅用于事后一致性检验。",
    "指标规范": {
        "指标": {k: {"名称": v["label"], "公式": v["formula"],
                     "含义": v["formula_cn"], "依据": v["why"],
                     "文献": v["refs"], "局限": v["caveat"]}
                 for k, v in MS.SPEC.items()},
        "归一": {
            "跨人": "稳健 z（中位数 / MAD），截断 ±3σ 后经 sigmoid 映射到 0–100",
            "参数": NORM_DIAG,
        },
        "数据质量": MS.DATA_QUALITY,
    },
    "一致性检验": CONSISTENCY,
    "总数": len(records),
    "档案": records,
}

out = os.path.join(ROOT, "cohort.json")
io.open(out, "w", encoding="utf-8").write(json.dumps(pool, ensure_ascii=False, indent=1))

print("总数:", len(records))
print()
hdr = "%-6s %-4s %-6s %-6s %-8s %-6s %-6s %-6s %-7s %s"
print(hdr % ("编号", "姓名", "脑疲劳", "情绪", "脑力指数", "疲劳%", "专注%", "压力%", "疲劳等级", "神经特质"))
for r in records:
    print(hdr % (r["档案编号"], r["姓名"], r["原生指标"]["脑疲劳度"], r["原生指标"]["情绪状态"],
                 r["原生指标"]["脑力指数"], r["厂商指标"]["疲劳度"], r["厂商指标"]["专注潜能"],
                 r["厂商指标"]["压力指数"], r["语义标签"]["疲劳等级"], r["语义标签"]["神经特质"]))
print()
print("输出:", out)
