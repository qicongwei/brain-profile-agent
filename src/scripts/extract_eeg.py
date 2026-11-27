# -*- coding: utf-8 -*-
"""从原始脑电 .xls 计算真实频段能量（Delta/Theta/Alpha/Beta）与信号元数据。"""
import io, os, sys, json, re

sys.path.insert(0, r"C:\Users\i\.workbuddy\binaries\python\envs\default\pylibs")
import xlrd
import numpy as np

DIR = r"C:\Users\i\Desktop\新建文件夹\AI 比赛"
OUT = r"C:\Users\i\WorkBuddy\2026-10-29-13-52-34\data\real_eeg.json"

FILES = [
    ("SUBJ-01", "SUBJ-01脑电原始数据.xls"),
    ("SUBJ-02", "SUBJ-02脑电原始数据.xls"),
    ("SUBJ-03", "SUBJ-03原始数据.xls"),
    ("SUBJ-04", "SUBJ-04脑电原始数据.xls"),
    ("SUBJ-05", "郭陈涵脑电原始数据.xls"),
    ("SUBJ-06", "SUBJ-06脑电原始数据.xls"),
    ("SUBJ-07", "蔡新宇原始脑电数据.xls"),
]

BANDS = [("Delta", 0.5, 4.0), ("Theta", 4.0, 8.0), ("Alpha", 8.0, 13.0), ("Beta", 13.0, 30.0)]


def parse_cell(s):
    """'0X0BA9,0X0993,...' -> np.array(int16)"""
    if not s:
        return None
    parts = s.split(",")
    arr = np.empty(len(parts), dtype=np.float64)
    n = 0
    for p in parts:
        p = p.strip()
        if not p:
            continue
        try:
            v = int(p, 16) if p.upper().startswith("0X") else int(float(p))
        except Exception:
            continue
        arr[n] = v
        n += 1
    return arr[:n]


def band_power(sig, fs):
    """返回各频段相对功率（%）。先做线性去趋势，压掉直流漂移对 Delta 的污染。"""
    if sig.size < 64:
        return None
    x = sig.astype(np.float64)
    # 线性去趋势（最小二乘拟合直线并减去）
    n = x.size
    t = np.arange(n, dtype=np.float64)
    A = np.vstack([t, np.ones(n)]).T
    coef, *_ = np.linalg.lstsq(A, x, rcond=None)
    x = x - (A @ coef)
    # 汉宁窗
    x = x * np.hanning(n)
    f = np.fft.rfft(x)
    p = (np.abs(f) ** 2)
    freqs = np.fft.rfftfreq(n, d=1.0 / fs)
    total = 0.0
    vals = {}
    for name, lo, hi in BANDS:
        m = (freqs >= lo) & (freqs < hi)
        v = float(p[m].sum())
        vals[name] = v
        total += v
    if total <= 0:
        return None
    return {k: v / total * 100.0 for k, v in vals.items()}


def secs_of(trange):
    """'2025-11-25 09:55:05～09:55:14' -> 9.0"""
    m = re.search(r"(\d{2}):(\d{2}):(\d{2})\D+(\d{2}):(\d{2}):(\d{2})", trange or "")
    if not m:
        return None
    h1, m1, s1, h2, m2, s2 = map(int, m.groups())
    a = h1 * 3600 + m1 * 60 + s1
    b = h2 * 3600 + m2 * 60 + s2
    d = b - a
    return d if d > 0 else None


def analyze(path):
    wb = xlrd.open_workbook(path, on_demand=True)
    sh = wb.sheet_by_index(0)
    heads = [str(sh.cell_value(0, c)).strip() for c in range(sh.ncols)]
    chans = heads[3:]
    times = [str(sh.cell_value(r, 2)) for r in range(1, sh.nrows)]
    names = [str(sh.cell_value(r, 1)) for r in range(1, sh.nrows)]

    # 采样率：用第 1 段（跳过起采静默）
    s0 = None
    for r in range(1, sh.nrows):
        cell = sh.cell_value(r, 3)
        arr = parse_cell(cell)
        if arr is not None:
            s0 = arr
            break
    dur0 = secs_of(times[0])
    fs = round(s0.size / dur0, 1) if (s0 is not None and dur0) else None

    # 全段平均频段功率（跳过前 3 段起采噪声）
    acc = {n: [] for n, _, _ in BANDS}
    segs = []
    used = 0
    dur_total = 0.0
    for r in range(1, sh.nrows):
        d = secs_of(times[r - 1])
        if d:
            dur_total += d
        if r <= 3:
            continue
        seg_vals = {n: [] for n, _, _ in BANDS}
        for c in range(3, sh.ncols):
            arr = parse_cell(sh.cell_value(r, c))
            if arr is None or arr.size == 0:
                continue
            bp = band_power(arr, fs or 170.0)
            if bp:
                for k in bp:
                    acc[k].append(bp[k])
                    seg_vals[k].append(bp[k])
        if any(seg_vals[k] for k in seg_vals):
            seg = {"段": len(segs) + 1, "时间": (times[r - 1] or "")[-8:]}
            for k in seg_vals:
                if seg_vals[k]:
                    seg[k] = round(float(np.mean(seg_vals[k])), 2)
            segs.append(seg)
        used += 1

    rel = {k: round(float(np.mean(v)), 2) for k, v in acc.items() if v}
    return {
        "文件": os.path.basename(path),
        "段数": sh.nrows - 1,
        "通道数": len(chans),
        "通道": chans,
        "采样率": fs,
        "总时长秒": round(dur_total, 1),
        "用于频谱段数": used,
        "相对频段功率": rel,
        "段级序列": segs,
        "第一段名": names[0] if names else "",
    }


out = {}
for who, fn in FILES:
    p = os.path.join(DIR, fn)
    try:
        r = analyze(p)
        out[who] = r
        print("OK  %-4s 段数=%-3d 通道=%-3d fs=%-5s 时长=%.0fs  频段=%s" %
              (who, r["段数"], r["通道数"], r["采样率"], r["总时长秒"],
               {k: r["相对频段功率"].get(k) for k in ["Delta", "Theta", "Alpha", "Beta"]}))
    except Exception as e:
        print("FAIL", who, type(e).__name__, e)

io.open(OUT, "w", encoding="utf-8").write(json.dumps(out, ensure_ascii=False, indent=1))
print("\n输出:", OUT)
