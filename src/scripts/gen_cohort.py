# -*- coding: utf-8 -*-
"""生成脑电档案池。分布设计参考真实人群特征：Beta主导占多数，疲劳度右偏分布。

【双轨数据模型】
  · 厂商指标 + 语义标签 = 「派生轨」：供判定引擎使用（L1 数值→语义等级→L3 判定）
  · 原生指标            = 「原生轨」：忠实复刻厂商测评报告的真实字段
                          （脑疲劳度/情绪状态 等级、脑力指数、脑区均衡度、
                            6 脑区分值、优势/弱势脑区、思维类型、学习专注力）

  两轨关系：原生轨是「报告实际给出的东西」，派生轨是「判定引擎需要的东西」。
  真实数据接入时，只需把报告字段填进原生轨，派生轨由映射规则算出。

【重要】新增字段使用独立的随机实例（rnd2），且在原字段之后生成，
        以保证 120 份档案的 厂商指标 / 语义标签 与历史版本逐字节一致。
"""
import json, random, os

random.seed(20261029)
rnd2 = random.Random(20261030)      # 原生轨专用，独立序列，不影响上面

TRAITS = [
    ("Beta主导型", 0.32, {"Alpha": (12, 18), "Beta": (26, 34), "Theta": (10, 14), "Delta": (6, 10)}),
    ("Alpha主导型", 0.22, {"Alpha": (22, 30), "Beta": (16, 23), "Theta": (12, 17), "Delta": (7, 11)}),
    ("Theta主导型", 0.18, {"Alpha": (14, 20), "Beta": (18, 25), "Theta": (20, 28), "Delta": (10, 15)}),
    ("均衡型",     0.28, {"Alpha": (17, 23), "Beta": (21, 27), "Theta": (14, 19), "Delta": (8, 12)}),
]

SLOTS = ["上午", "下午", "晚间"]
AGES = ["18-22", "23-25", "26-30"]

# 脑区相对权重（参考真实报告：左后/右前偏强，右中偏弱）
REGION_W = {"左前": 0.90, "左中": 1.03, "左后": 1.22, "右前": 1.11, "右中": 0.64, "右后": 1.00}

# 语义等级 -> 厂商报告的等级用词
LEVEL2VENDOR = {"低": "优秀", "中": "良好", "高": "一般"}


def pick_trait():
    r = random.random()
    acc = 0.0
    for name, w, bands in TRAITS:
        acc += w
        if r <= acc:
            return name, bands
    return TRAITS[-1][0], TRAITS[-1][2]


def level_of(v, low_cut, high_cut):
    """数值 -> 语义等级。这是 L1 层核心：把算术变成归类。"""
    if v < low_cut:
        return "低"
    if v <= high_cut:
        return "中"
    return "高"


def fatigue_level(v):
    if v < 40:
        return "低"
    if v < 65:
        return "中"
    return "高"


def make_native(fatigue_lv, stress_lv, focus, bands):
    """由派生轨的语义等级反推厂商报告的原生字段（保证两轨自洽）。

    映射口径（与知识库文档一致，可现场解释）：
      脑疲劳度  ← 疲劳等级（低→优秀 / 中→良好 / 高→一般）
      情绪状态  ← 压力等级（同上）
      脑力指数  ← 专注潜能（厂商口径 0~100，参考值：正常 ≥79）
      脑区分值  ← 频段综合活动 × 脑区相对权重（带轻微个体抖动）
      脑区均衡度 ← 6 区离散程度：(max-min)/mean × 10
    """
    alpha, beta, theta, delta = bands["Alpha"], bands["Beta"], bands["Theta"], bands["Delta"]

    # 6 脑区分值
    base = (alpha + beta + theta + delta) / 4.0 * 0.60
    regions = {}
    for r, w in REGION_W.items():
        regions[r] = round(base * w * rnd2.uniform(0.92, 1.08), 2)
    hi = max(regions, key=regions.get)
    lo = min(regions, key=regions.get)
    vals = list(regions.values())
    mean = sum(vals) / len(vals)
    balance = round((max(vals) - min(vals)) / mean * 10, 2)     # 与真实报告 6.82 同量级

    # 思维类型（10 项，厂商报告为百分比口径）
    think = {
        "逆向": round(rnd2.uniform(20, 72), 2),
        "抽象": round(rnd2.uniform(9, 30), 2),
        "线性": round(rnd2.uniform(9, 30), 2),
        "形象": round(rnd2.uniform(12, 40), 2),
        "直觉": round(rnd2.uniform(12, 45), 2),
        "定向": round(rnd2.uniform(9, 30), 2),
        "创新": round(rnd2.uniform(9, 35), 2),
        "逻辑": round(rnd2.uniform(20, 60), 2),
        "发散": round(rnd2.uniform(20, 55), 2),
        "聚合": round(rnd2.uniform(20, 55), 2),
    }

    # 学习专注力（5 项）
    focus5 = {k: int(rnd2.uniform(40, 95)) for k in
              ["自控意志", "倾听注意", "思维分析", "综合记忆", "知识运用"]}

    return {
        "脑疲劳度": LEVEL2VENDOR[fatigue_lv],
        "情绪状态": LEVEL2VENDOR[stress_lv],
        "脑力指数": round(float(focus), 2),
        "脑区均衡度": balance,
        "脑区分值": regions,
        "优势脑区": hi,
        "弱势脑区": lo,
        "思维类型": think,
        "学习专注力": focus5,
    }


def make_record(idx):
    subj = f"SUBJ-{idx:04d}"
    trait, bands = pick_trait()
    # 疲劳度右偏：多数人偏低疲劳
    fatigue = min(98, max(5, int(random.gauss(38, 20))))
    focus = min(98, max(8, int(random.gauss(66, 18))))
    relax = min(98, max(10, int(random.gauss(58, 17))))
    stress = min(98, max(5, int(random.gauss(42, 19))))

    def band(k):
        lo, hi = bands[k]
        return round(random.uniform(lo, hi), 1)

    alpha, beta, theta, delta = band("Alpha"), band("Beta"), band("Theta"), band("Delta")

    fat_lv = fatigue_level(fatigue)
    foc_lv = level_of(focus, 50, 75)
    str_lv = level_of(stress, 35, 60)

    return {
        "档案编号": subj,
        "采集日期": f"2026-{random.randint(8, 10):02d}-{random.randint(1, 28):02d}",
        "采集时段": random.choice(SLOTS),
        "性别": random.choice(["男", "女"]),
        "年龄段": random.choice(AGES),
        "原始数据指针": {
            "文件": f"hex/{subj}.csv",
            "点位": ["Fp1", "Fp2", "F3", "F4", "F7", "F8", "C3", "C4"],
            "采样率": "256Hz",
        },
        # ---------------- 原生轨：厂商报告真实字段 ----------------
        "原生指标": make_native(fat_lv, str_lv, focus,
                                {"Alpha": alpha, "Beta": beta, "Theta": theta, "Delta": delta}),
        # ---------------- 派生轨：判定引擎使用 ----------------
        "厂商指标": {
            "疲劳度": fatigue,
            "专注潜能": focus,
            "放松指数": relax,
            "压力指数": stress,
            "Alpha能量": alpha,
            "Beta能量": beta,
            "Theta能量": theta,
            "Delta能量": delta,
            "Alpha_Beta比": round(alpha / beta, 2),
        },
        "语义标签": {
            "神经特质": trait,
            "疲劳等级": fat_lv,
            "专注等级": foc_lv,
            "压力等级": str_lv,
        },
    }


records = [make_record(i) for i in range(1, 121)]
pool = {
    "生成说明": "占位档案池，对接真实数据时替换本文件即可，结构不变。",
    "总数": len(records),
    "档案": records,
}

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cohort.json")
with open(out, "w", encoding="utf-8") as f:
    json.dump(pool, f, ensure_ascii=False, indent=1)

# 打印分布统计，便于核对
from collections import Counter
print("总数:", len(records))
print("特质分布:", dict(Counter(r["语义标签"]["神经特质"] for r in records)))
print("疲劳等级:", dict(Counter(r["语义标签"]["疲劳等级"] for r in records)))
print("专注等级:", dict(Counter(r["语义标签"]["专注等级"] for r in records)))
print("平均疲劳度:", round(sum(r["厂商指标"]["疲劳度"] for r in records) / len(records), 1))
print("脑疲劳度(原生):", dict(Counter(r["原生指标"]["脑疲劳度"] for r in records)))
print("情绪状态(原生):", dict(Counter(r["原生指标"]["情绪状态"] for r in records)))
print("平均脑力指数:", round(sum(r["原生指标"]["脑力指数"] for r in records) / len(records), 1))
print("输出:", out)
