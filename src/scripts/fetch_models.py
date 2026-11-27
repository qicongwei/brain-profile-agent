# -*- coding: utf-8 -*-
"""
把 Qwen2.5 的 ONNX 权重拉到本地 models/ 目录，供离线包使用。

特点：
  - 多线程分片下载（ModelScope 支持 Range）
  - 断点续传：分片文件 .partN 存在即跳过已完成部分
  - 校验字节数，不全就重下

用法：
  python fetch_models.py            下载全部
  python fetch_models.py 0.5b       只下 0.5B
"""
import os
import ssl
import sys
import time
import threading
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MS = "https://www.modelscope.cn/models/onnx-community/{repo}/resolve/master/{path}"
CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/138"}

REPOS = {
    "0.5b": "Qwen2.5-0.5B-Instruct",
    "1.5b": "Qwen2.5-1.5B-Instruct",
}

SMALL = ["config.json", "tokenizer.json", "tokenizer_config.json", "generation_config.json"]
BIG = "onnx/model_q4f16.onnx"
DTYPES = {"q4f16": "onnx/model_q4f16.onnx", "q4": "onnx/model_q4.onnx"}


def head_size(url):
    req = urllib.request.Request(url, headers=dict(UA, Range="bytes=0-0"))
    with urllib.request.urlopen(req, timeout=60, context=CTX) as r:
        cr = r.headers.get("Content-Range") or ""
        if "/" in cr:
            return int(cr.split("/")[-1])
        return int(r.headers.get("Content-Length"))


def fetch(url, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=180, context=CTX) as r, open(dst, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    return os.path.getsize(dst)


def ranged(url, dst, total, parts=4):
    """分片下载，每片一个 .partN，全部完成后拼接"""
    parent = os.path.dirname(dst)
    if parent:
        os.makedirs(parent, exist_ok=True)
    seg = total // parts
    chunks = []
    for i in range(parts):
        s = i * seg
        e = total - 1 if i == parts - 1 else (i + 1) * seg - 1
        chunks.append((s, e, "%s.part%d" % (dst, i)))

    def work(idx):
        s, e, path = chunks[idx]
        need = e - s + 1
        if os.path.exists(path) and os.path.getsize(path) == need:
            return
        for attempt in range(4):
            try:
                have = os.path.getsize(path) if os.path.exists(path) else 0
                if have >= need:
                    return
                req = urllib.request.Request(
                    url, headers=dict(UA, Range="bytes=%d-%d" % (s + have, e)))
                with urllib.request.urlopen(req, timeout=300, context=CTX) as r:
                    with open(path, "ab") as f:
                        while True:
                            b = r.read(1 << 20)
                            if not b:
                                break
                            f.write(b)
                            have += len(b)
                # 连接可能提前关闭：只有真下满才算成功，否则继续重试
                if have >= need:
                    return
            except Exception as ex:
                print("    分片 %d 重试 %d: %s" % (idx, attempt + 1, str(ex)[:60]))
                time.sleep(2)

    ts = [threading.Thread(target=work, args=(i,)) for i in range(parts)]
    t0 = time.time()
    for t in ts:
        t.start()
    while any(t.is_alive() for t in ts):
        done = sum(os.path.getsize(p) for _, _, p in chunks if os.path.exists(p))
        pct = min(100, done * 100 // max(total, 1))
        sys.stdout.write("\r    %3d%%  %6.1f / %.1f MB  %.1fs" %
                         (pct, done / 1048576, total / 1048576, time.time() - t0))
        sys.stdout.flush()
        time.sleep(1)
    for t in ts:
        t.join()

    with open(dst, "wb") as out:
        for _, _, p in chunks:
            with open(p, "rb") as f:
                while True:
                    b = f.read(1 << 22)
                    if not b:
                        break
                    out.write(b)
    got = os.path.getsize(dst)
    if got != total:
        # 不完整：整体作废，下次调用重下（不留半成品骗自己）
        os.remove(dst)
        for _, _, p in chunks:
            if os.path.exists(p):
                os.remove(p)
        raise IOError("拼接后大小不符：%d != %d，已丢弃" % (got, total))
    for _, _, p in chunks:
        os.remove(p)
    print("\r    完成 %.1f MB  %.1fs          " % (got / 1048576, time.time() - t0))


def main():
    which = sys.argv[1:] or list(REPOS)
    for key in which:
        repo = REPOS[key]
        outdir = os.path.join(ROOT, "models", "qwen2.5-" + key)
        print("=== %s -> %s" % (repo, outdir))
        for rel in SMALL:
            dst = os.path.join(outdir, rel)
            if os.path.exists(dst) and os.path.getsize(dst) > 0:
                print("  跳过 %-28s %.2f MB" % (rel, os.path.getsize(dst) / 1048576))
                continue
            n = fetch(MS.format(repo=repo, path=rel), dst)
            print("  下载 %-28s %.2f MB" % (rel, n / 1048576))
        dst = os.path.join(outdir, BIG)
        url = MS.format(repo=repo, path=BIG)
        total = head_size(url)
        if os.path.exists(dst):
            cur = os.path.getsize(dst)
            if cur == total:
                print("  跳过 %-28s %.2f MB（完整）" % (BIG, cur / 1048576))
                continue
            print("  发现不完整 %-20s %.1f / %.1f MB，重下" % (BIG, cur / 1048576, total / 1048576))
            os.remove(dst)
        print("  %s  %.1f MB  分片下载…" % (BIG, total / 1048576))
        ranged(url, dst, total, parts=4)
    print("\n完成。")


if __name__ == "__main__":
    main()
