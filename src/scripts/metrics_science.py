# -*- coding: utf-8 -*-
"""
脑电 → 状态指标的科学计算模块（权威实现，构建期运行）

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
一、这里为什么值得信
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. 每个指标都有**公开文献给出的公式**，不是"看着像"调出来的
2. 计算过程**可复现**：输入是四频段相对功率，中间量全部落盘
3. **不拿厂商报告当答案**：报告等级只做事后一致性检验，
   检验结果（包括不支持预期的那部分）都如实记录

二、三个指标
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
┌──────────┬────────────┬──────────────────────────────────────────┐
│ 客观疲劳 │ θ/β        │ Theta/Beta Ratio，认知疲劳与注意控制下降  │
│          │            │ 的经典标志；疲劳时 θ 升、β 降             │
├──────────┼────────────┼──────────────────────────────────────────┤
│ 专注潜能 │ β/(α+θ)    │ Engagement Index                         │
│          │            │ Pope, Bogart & Bartolome (1995)           │
│          │            │ Biol Psychol 40(1-2):187-195, PMID 7647180│
├──────────┼────────────┼──────────────────────────────────────────┤
│ 唤醒水平 │ β/α        │ α 抑制 ↔ 皮层激活（Ray & Cole, 1985）    │
│          │            │ β 随认知负荷上升（Chikhi et al., 2022）   │
└──────────┴────────────┴──────────────────────────────────────────┘

三、为什么不用 δ
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
本批数据由厂商设备导出，**未做高通滤波**：δ 占比 28%–80%，
而清醒状态正常应在 10% 以下。δ 段被低频漂移与眼动伪迹主导，
把它放进任何公式都会把伪迹当成"困倦"。
SUBJ-07的 δ=80.2%、β=2.9%，属于典型伪迹主导，不是生理状态。
因此三个指标一律只用 θ/α/β，δ 仅作数据质量提示。

四、本样本的实测结论（必须如实记录）
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
n=7，Spearman 与厂商报告等级的相关（数值由本模块 compute 后落盘到
cohort.json 的 `一致性检验` 字段，是唯一权威口径）：

    θ/β       vs 脑疲劳等级  −0.464  vs 情绪等级  +0.429
    β/(α+θ)   vs 脑疲劳等级  +0.607  vs 情绪等级  −0.143
    β/α       vs 脑疲劳等级  +0.393  vs 情绪等级  −0.286

**没有一个频段指标与厂商"脑疲劳度"等级方向一致。**
可能原因：厂商算法（脑象图）与本组公开指标测的不是同一构造；
16 通道平均抹掉了额区 θ / 枕区 α 的空间信息；未滤波数据质量受限。
n=7 时 Spearman 的置信区间极宽，上述相关均不构成统计证据。

→ 所以本作品**不用脑电去覆盖主观判断**，而是用两者的**差异**：
   主观报累、客观指标不累 = 假性疲劳；两边都累 = 真性疲劳。
   这不是退让，而是疲劳研究里公认的"主客观分离"现象。
"""
import json
import math
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "..", "data")

SPEC = {
    "fatigue": {
        "label": "客观疲劳",
        "formula": "θ/β",
        "formula_cn": "Theta/Beta 比",
        "uses": ["Theta", "Beta"],
        "why": "认识疲劳最稳定的脑电标志是 θ 升高、β 下降。"
               "θ/β 因此被广泛用作注意控制下降与疲劳累积的指标。",
        "refs": [
            {"text": "Wascher, E., et al. (2014). Frontal theta activity reflects "
                     "distinct aspects of mental fatigue. Biological Psychology, 96, 36-45.",
             "note": "额区 θ 随任务时长持续上升，是与疲劳关联最稳的单一指标"},
            {"text": "Lal, S. K. L., & Craig, A. (2002). Electroencephalography activity "
                     "associated with driver fatigue: A review. Human Factors, 44(3), 499-513.",
             "note": "疲劳时功率向低频偏移（δ/θ/α 升、β 降）"},
            {"text": "Lubar, J. F. (1991). Discourse on the development of EEG diagnostics "
                     "and biofeedback for attention-deficit/hyperactivity disorders.",
             "note": "θ/β 比作为注意调控水平的经典指标"},
        ],
        "caveat": "θ 同时受眼动与眨眼影响。本批数据未经高通滤波，"
                  "θ 可能残留部分伪迹，因此这些数值只作**相对定位**——"
                  "先说清它在采集队列里的相对位置，不解读为绝对疲劳值。",
    },
    "focus": {
        "label": "专注潜能",
        "formula": "β/(α+θ)",
        "formula_cn": "参与度指数（Engagement Index）",
        "uses": ["Beta", "Alpha", "Theta"],
        "why": "β 反映主动认知加工，α 反映相对空闲，θ 反映走神。"
               "NASA 用它评估操作员的任务投入程度，在多个候选指标中区分效果最好。",
        "refs": [
            {"text": "Pope, A. T., Bogart, E. H., & Bartolome, D. S. (1995). Biocybernetic "
                     "system evaluates indices of operator engagement in automated task. "
                     "Biological Psychology, 40(1-2), 187-195. "
                     "doi:10.1016/0301-0511(95)05116-3 · PMID: 7647180",
             "note": "在四个候选指标中，β/(α+θ) 最能反映任务投入状态"},
        ],
        "caveat": "原作者明确说明：该指数基于线性假设、分析窗口约 1 分钟、"
                  "个体差异大，不适用于 10 秒级分辨率。本作品按其段（约 10 秒）计算，"
                  "只在整体趋势层面解读。",
    },
    "arousal": {
        "label": "唤醒水平",
        "formula": "β/α",
        "formula_cn": "皮层唤醒度",
        "uses": ["Beta", "Alpha"],
        "why": "α 波在皮层激活时被抑制（alpha blocking），β 随认知负荷上升，"
               "二者比值是唤醒程度的常用代理。",
        "refs": [
            {"text": "Ray, W. J., & Cole, H. W. (1985). EEG alpha activity reflects "
                     "attentional demands, and beta activity reflects emotional and "
                     "cognitive processes. Science, 228(4700), 750-752.",
             "note": "α 随注意需求变化，β 随情绪与认知加工变化"},
            {"text": "Chikhi, S., Matton, N., & Blanchet, S. (2022). EEG power spectral "
                     "measures as indicators of mental workload: A meta-analysis.",
             "note": "认知负荷对 β 功率有中等强度正效应（g≈0.50）"},
        ],
        "caveat": "唤醒 ≠ 压力。高唤醒也可能是兴奋或专注，"
                  "所以本指标只作「紧张程度」参考，判定逻辑中权重最低。",
    },
}

DATA_QUALITY = {
    "样本量": 7,
    "采集设备": "厂商脑象图设备（16 通道，170.6 Hz，每段约 10 秒）",
    "通道": "Fp1 Fp2 F3 F4 C3 C4 P3 P4 O1 O2 F7 F8 T3 T4 T5 T6（链接耳参考）",
    "已知问题": [
        "原始导出未做高通滤波：δ 占比 28%–80%，清醒状态正常应 <10%",
        "16 通道已平均，空间信息丢失（无法分离额区 θ 与枕区 α）",
        "段间波动大（如同一被试 δ 在 9%–88% 之间跳变），提示伪迹未完全剔除",
    ],
    "处理": "三个指标只用 θ/α/β；δ 不参与计算，仅作数据质量提示；"
            "均经队列稳健归一（中位数 + MAD）映射到 0–100，属相对量，不作绝对判读",
}


def _bp(seg):
    return {k: float(seg.get(k, 0) or 0) for k in ("Delta", "Theta", "Alpha", "Beta")}


def raw_metrics(bp):
    """四频段 → 三个原始比值（未归一）。只用 θ/α/β，见模块头注释第三节。"""
    t, a, b = bp["Theta"], bp["Alpha"], bp["Beta"]
    eps = 1e-6
    return {
        "fatigue": t / max(b, eps),               # θ/β
        "focus": b / max(a + t, eps),             # β/(α+θ)
        "arousal": b / max(a, eps),               # β/α
    }


def _sigmoid(x):
    return 1.0 / (1.0 + math.exp(-x))


def _stats(vals):
    n = len(vals)
    if n == 0:
        return 0.0, 1.0
    mu = sum(vals) / n
    var = sum((v - mu) ** 2 for v in vals) / n
    sd = math.sqrt(var)
    return mu, (sd if sd > 1e-9 else 1.0)


def score_from_z(z):
    """z=0 → 50 分；z=+2 → 约 89；z=-2 → 约 11。用 sigmoid 防止撞墙。"""
    return round(100.0 * _sigmoid(z * 1.1), 1)


def _median(vals):
    v = sorted(vals)
    n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def compute_subject(eeg):
    """
    段级序列 → 三个指标。

    两种归一，用途不同（这点经常被混为一谈）：
      · 段级 z：拿每一段和"本人全部分段"比 → 用来看**采集内的漂移**
      · 整体分：拿本人的中位数和**全体被试**比 → 用来给出一个 0–100 的量级
        （若只用本人基线，中位数必然落在 50 分，指标卡就失去意义）
    """
    segs = eeg.get("段级序列") or []
    seq = []
    for sg in segs:
        bp = _bp(sg)
        m = raw_metrics(bp)
        seq.append({"段": sg.get("段"), "时间": sg.get("时间"),
                    "raw": m, "delta": bp["Delta"]})
    if not seq:
        return None

    base = {}
    for k in ("fatigue", "focus", "arousal"):
        vals = [s["raw"][k] for s in seq]
        mu, sd = _stats(vals)
        base[k] = {"mu": round(mu, 4), "sd": round(sd, 4)}

    for s in seq:
        s["z"] = {k: round((s["raw"][k] - base[k]["mu"]) / base[k]["sd"], 3)
                  for k in base}

    overall = {}
    for k in ("fatigue", "focus", "arousal"):
        vals = [s["raw"][k] for s in seq]
        overall[k] = {
            "raw": round(_median(vals), 4),
            "p25": round(sorted(vals)[len(vals) // 4], 4),
            "p75": round(sorted(vals)[(len(vals) * 3) // 4], 4),
        }

    # 数据质量：δ 占比过高 = 伪迹主导，给出提示
    deltas = [s["delta"] for s in seq]
    d_med = _median(deltas)
    quality = "ok"
    if d_med > 40:
        quality = "noisy"
    elif d_med > 25:
        quality = "suspect"

    return {
        "基线": base,
        "整体原始值": overall,
        "段级": [{"段": s["段"], "时间": s["时间"],
                  "疲劳z": s["z"]["fatigue"], "专注z": s["z"]["focus"],
                  "唤醒z": s["z"]["arousal"]} for s in seq],
        "数据质量": {
            "判定": quality,
            "delta中位数": round(d_med, 1),
            "说明": ("δ 占比正常" if quality == "ok" else
                     "δ 占比偏高，提示存在低频伪迹；指标仅作同人前后比较"),
        },
    }


def _robust_stats(vals):
    """
    稳健中心与尺度：中位数 + MAD。

    为什么不用均值和标准差：n=7 时只要有一个人离群（本批数据里
    SUBJ-07 δ=81%、SUBJ-05 β=53% 都属极端），均值和方差会被它拉走，
    其余 5 个人就被压到 30–50 分这一窄带里，指标卡失去区分度。
    MAD 对离群点不敏感，能保住大部分人的区分度。
    """
    med = _median(vals)
    dev = [abs(v - med) for v in vals]
    mad = _median(dev)
    scale = 1.4826 * mad            # 与正态分布标准差对齐的常数
    if scale < 1e-9:
        scale = _stats(vals)[1] or 1.0
    return med, scale


def normalize_across(subjects):
    """
    跨被试归一：把每人的中位数比值，转成 0–100 分。
    仅在全体样本层面做，文档里注明 n=7 的局限。
    """
    keys = ("fatigue", "focus", "arousal")
    out = {k: {} for k in keys}
    diag = {}
    for k in keys:
        vals = [subjects[n]["整体原始值"][k]["raw"] for n in subjects]
        med, scale = _robust_stats(vals)
        diag[k] = {"中位数": round(med, 4), "MAD尺度": round(scale, 4)}
        for n in subjects:
            z = (subjects[n]["整体原始值"][k]["raw"] - med) / scale
            # 截断到 ±3σ，防止极端点把分数顶到 0 或 100
            zc = max(-3.0, min(3.0, z))
            out[k][n] = {"z": round(z, 3), "score": score_from_z(zc)}
    return out, diag


# ---------------------------------------------------------------- 一致性检验
def _rank(v):
    s = sorted(range(len(v)), key=lambda i: v[i])
    r = [0] * len(v)
    for pos, i in enumerate(s):
        r[i] = pos + 1
    return r


def spearman(xs, ys):
    n = len(xs)
    if n < 3:
        return 0.0
    rx, ry = _rank(xs), _rank(ys)
    mx, my = sum(rx) / n, sum(ry) / n
    num = sum((rx[i] - mx) * (ry[i] - my) for i in range(n))
    den = math.sqrt(sum((rx[i] - mx) ** 2 for i in range(n)) *
                    sum((ry[i] - my) ** 2 for i in range(n)))
    return round(num / den, 3) if den else 0.0


def consistency_report(names, raw_by_name, reports):
    """如实记录各指标与厂商报告等级的相关，不做筛选。"""
    L = {"优秀": 1, "良好": 2, "一般": 3}
    fatigue_lv = [L.get(reports[n].get("脑疲劳度"), 2) for n in names]
    affect_lv = [L.get(reports[n].get("情绪状态"), 2) for n in names]
    iq = [float(reports[n].get("脑力指数") or 0) for n in names]

    rows = []
    for k, meta in (("fatigue", "客观疲劳 θ/β"),
                    ("focus", "专注潜能 β/(α+θ)"),
                    ("arousal", "唤醒水平 β/α")):
        vals = [raw_by_name[n][k]["raw"] if isinstance(raw_by_name[n][k], dict)
                else raw_by_name[n][k] for n in names]
        rows.append({
            "指标": meta,
            "vs 脑疲劳等级": spearman(vals, fatigue_lv),
            "vs 情绪等级": spearman(vals, affect_lv),
            "vs 脑力指数": spearman(vals, iq),
        })
    return {
        "n": len(names),
        "方法": "Spearman 秩相关，等级序数 优秀=1 / 良好=2 / 一般=3",
        "结论": "n=7 时秩相关的置信区间极宽，以下数值只作方向参考，不构成统计证据。"
                "本样本中没有指标与「脑疲劳度」等级同向，已如实保留。",
        "明细": rows,
    }


if __name__ == "__main__":
    eegs = json.load(open(os.path.join(DATA, "real_eeg.json"), encoding="utf-8"))
    reps = json.load(open(os.path.join(DATA, "real_reports.json"), encoding="utf-8"))
    R = {r["姓名"]: r for r in reps if r.get("姓名")}

    subs = {}
    for n, e in eegs.items():
        subs[n] = compute_subject(e)

    norm, ndiag = normalize_across(subs)
    names = list(subs)

    print("%-8s %-10s %-10s %-10s %-8s" % ("姓名", "客观疲劳", "专注潜能", "唤醒水平", "δ中位"))
    for n in names:
        q = subs[n]["数据质量"]
        print("%-8s %6.1f 分   %6.1f 分   %6.1f 分   %5.1f%% %s" % (
            n,
            norm["fatigue"][n]["score"], norm["focus"][n]["score"],
            norm["arousal"][n]["score"], q["delta中位数"],
            "" if q["判定"] == "ok" else "⚠"))

    print()
    rep = consistency_report(names, {n: subs[n]["整体原始值"] for n in names}, R)
    print("一致性检验（%s）：" % rep["方法"])
    for row in rep["明细"]:
        print("  %-18s 脑疲劳 %+.2f   情绪 %+.2f   脑力指数 %+.2f" % (
            row["指标"], row["vs 脑疲劳等级"], row["vs 情绪等级"], row["vs 脑力指数"]))
    print()
    print(rep["结论"])
