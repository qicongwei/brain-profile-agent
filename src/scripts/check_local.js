/**
 * 本地大模型端到端验证
 * ------------------------------------------------------------
 * 在真浏览器（有头，真 GPU）里走完整链路：
 *   打开页面 → 选档案 → 切「本地大模型」 → 发问 → 流式输出 → 后校验
 *
 * 覆盖：
 *   1. 多线程是否真的开启（crossOriginIsolated）
 *   2. 模型能否从本地 models/ 加载（不联网）
 *   3. 首字延迟 / 总耗时
 *   4. 输出是否与判定结论一致（不越权改判）
 *   5. 数字后校验是否生效
 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9347;
const USERDIR = path.join(os.tmpdir(), "cdp_local_" + Date.now());
const BASE = process.env.BB_BASE || "http://127.0.0.1:8765";

const args = process.argv.slice(2);
const MODEL = (args.find(a => a.startsWith("--model=")) || "").split("=")[1] || "qwen2.5-0.5b";
const sleep = ms => new Promise(r => setTimeout(r, ms));

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString("base64");
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      headers: { Connection: "Upgrade", Upgrade: "websocket",
        "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" }
    });
    req.on("upgrade", (res, socket) => {
      const sock = socket; let buf = Buffer.alloc(0); const hs = [];
      sock.on("data", d => {
        buf = Buffer.concat([buf, d]);
        while (true) {
          if (buf.length < 2) break;
          let len = buf[1] & 0x7f, off = 2;
          if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
          else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          if (buf.length < off + len) break;
          const payload = buf.slice(off, off + len).toString("utf8");
          buf = buf.slice(off + len);
          hs.forEach(h => h(payload));
        }
      });
      resolve({
        send(obj) {
          const data = Buffer.from(JSON.stringify(obj), "utf8");
          const len = data.length; let header;
          if (len < 126) header = Buffer.from([0x81, 0x80 | len]);
          else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
          else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
          const mask = crypto.randomBytes(4);
          const m = Buffer.alloc(len);
          for (let i = 0; i < len; i++) m[i] = data[i] ^ mask[i % 4];
          sock.write(Buffer.concat([header, mask, m]));
        },
        onMessage(h) { hs.push(h); },
        close() { sock.destroy(); }
      });
    });
    req.on("error", reject); req.end();
  });
}

const getJSON = p => new Promise((res, rej) => {
  http.get({ host: "127.0.0.1", port: PORT, path: p }, r => {
    let s = ""; r.on("data", d => s += d); r.on("end", () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
  }).on("error", rej);
});

const checks = [];
const chk = (name, cond, detail) => {
  checks.push({ name, ok: !!cond, detail });
  console.log((cond ? "  ✅ " : "  ❌ ") + name + (detail !== undefined ? "  → " + detail : ""));
};

(async () => {
  const chrome = spawn(CHROME, [
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR,
    "--window-size=1280,900", "--window-position=30,30",
    "--enable-unsafe-webgpu",
    "about:blank"
  ], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 80; i++) {
    try { ver = await getJSON("/json/version"); break; } catch { await sleep(250); }
  }
  if (!ver) { console.error("Chrome 启动失败"); chrome.kill(); process.exit(1); }

  const page = (await getJSON("/json/list")).find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);

  let id = 0; const pending = new Map();
  ws.onMessage(raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    ws.send({ id: mid, method, params });
  });

  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Console.enable");

  const pageErrors = [];
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.method === "Runtime.exceptionThrown") {
      pageErrors.push((m.params.exceptionDetails.text || "") + " " +
        ((m.params.exceptionDetails.exception || {}).description || "").slice(0, 160));
    }
  });

  const ev = async (expr, awaitPromise = true) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " +
      ((r.exceptionDetails.exception || {}).description || "").slice(0, 200));
    return r.result && r.result.value;
  };

  console.log("=== 1. 打开页面 ===");
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });

  /* --- 测试登录：注册/登录 tester 后解锁数据，再跑后续断言 --- */
  await sleep(1700);
  await cmd("Runtime.evaluate", {
    expression: `(async () => {
      if (typeof __authTest === "undefined") return "no-hook";
      const accs = await __authTest.accounts();
      if (!accs.some(a => a.username === "tester")) {
        await __authTest.register("tester", "test-pass-123");
      }
      const l = await __authTest.login("tester", "test-pass-123");
      if (!l.ok) return "login-fail:" + l.error;
      await __authTest.boot({ migrated: false });
      return "ok";
    })()`,
    awaitPromise: true, returnByValue: true
  });
  await sleep(1500);

  await sleep(3000);

  const env = await ev(`(() => ({
    isolated: !!window.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== "undefined",
    cores: navigator.hardwareConcurrency,
    hasTFMGlobal: typeof LOCAL_LLM !== "undefined"
  }))()`);
  console.log("  环境:", JSON.stringify(env));
  chk("跨源隔离已开启（多线程前提）", env.isolated === true, env.isolated);
  chk("SharedArrayBuffer 可用", env.sab === true, env.sab);
  chk("本地模型模块已注入", env.hasTFMGlobal === true, env.hasTFMGlobal);

  console.log("\n=== 2. 选档案 + 切本地模式 ===");
  await ev(`(() => {
    const s = document.getElementById("subjSel");
    s.value = "0"; s.dispatchEvent(new Event("change"));
    LLM_CONFIG.mode = "local"; LOCAL_LLM.model = "${MODEL}";
    if (typeof updateModeBadge === "function") updateModeBadge();
    return "ok";
  })()`);
  await sleep(500);
  const subj = await ev(`(() => {
    const r = activeRecord();
    return r ? { id: r.档案编号, 疲劳: r.厂商指标.疲劳度, 专注: r.厂商指标.专注潜能,
                 压力: r.厂商指标.压力指数, 等级: r.语义标签.疲劳等级 } : null;
  })()`);
  console.log("  当前档案:", JSON.stringify(subj, null, 0));
  chk("已选中档案", !!subj);

  console.log("\n=== 3. 加载模型（本地文件，不联网）===");
  const netBefore = await ev(`performance.getEntriesByType("resource").length`);
  const tLoad = Date.now();
  await ev(`loadLocalModel()`);
  const loadMs = Date.now() - tLoad;
  const lm = await ev(`(() => ({
    status: LOCAL_LLM.status, device: LOCAL_LLM.resolvedDevice,
    loadMs: LOCAL_LLM.loadMs, error: LOCAL_LLM.error
  }))()`);
  console.log("  加载结果:", JSON.stringify(lm));
  chk("模型加载成功", lm.status === "ready", lm.status + " / " + lm.device + " / " + (lm.loadMs / 1000).toFixed(1) + "s");

  const netAfter = await ev(`(() => {
    const rs = performance.getEntriesByType("resource");
    const ext = rs.filter(r => !r.name.startsWith(location.origin));
    return { total: rs.length, external: ext.length, extNames: ext.slice(0,5).map(r => r.name) };
  })()`);
  console.log("  资源请求:", JSON.stringify(netAfter));
  chk("加载过程无外部请求", netAfter.external === 0, "外部 " + netAfter.external + " 个");

  console.log("\n=== 4. 发一句话，测流式 ===");
  const q1 = "我今晚还能继续学吗？";
  await ev(`(() => {
    window.__botBase = document.querySelectorAll("#msgs .msg.bot").length;
    window.__t0 = performance.now(); window.__firstChunk = null;
    const mo = new MutationObserver(() => {
      const bs = document.querySelectorAll("#msgs .msg.bot .bubble");
      if (bs.length <= window.__botBase) return;
      const last = bs[bs.length - 1];
      if (last && !window.__firstChunk) {
        const t = last.textContent.trim();
        if (t.length > 2 && !t.includes("正在组织语言") && !t.includes("还没加载")) {
          window.__firstChunk = performance.now() - window.__t0;
        }
      }
    });
    mo.observe(document.getElementById("msgs"), { childList: true, subtree: true, characterData: true });
    send(${JSON.stringify(q1)});
    return "ok";
  })()`);

  let done = false, waited = 0;
  while (waited < 180000) {
    await sleep(1500); waited += 1500;
    done = await ev(`(() => {
      const bs = document.querySelectorAll("#msgs .msg.bot .bubble");
      const last = bs[bs.length - 1];
      if (bs.length <= window.__botBase) return false;
      // 以「推理链路折叠块出现」为准：那是最终渲染完成的标志
      return !!last.querySelector(".trace");
    })()`);
    if (done) break;
    if (waited % 15000 === 0) console.log("  … 已等待 " + (waited / 1000) + "s");
  }

  const out = await ev(`(() => {
    const bs = document.querySelectorAll("#msgs .msg.bot .bubble");
    const last = bs[bs.length - 1];
    return {
      text: last ? last.textContent.replace(/\\s+/g, " ").trim() : "",
      hasBadge: last ? !!last.querySelector(".vbadge, .badge, [class*=badge]") : false,
      hasTrace: last ? !!last.querySelector(".trace") : false,
      hasSafefix: last ? !!last.querySelector(".safefix") : false,
      firstChunkMs: window.__firstChunk ? Math.round(window.__firstChunk) : null,
      totalMs: Math.round(performance.now() - window.__t0)
    };
  })()`);
  console.log("  首字延迟:", out.firstChunkMs, "ms | 总耗时:", out.totalMs, "ms");
  console.log("  输出:", out.text.slice(0, 180));
  chk("有回答输出", out.text.length > 10, out.text.length + " 字");
  chk("流式：首字明显早于总耗时", out.firstChunkMs != null && out.firstChunkMs < out.totalMs * 0.7,
      out.firstChunkMs + "ms / " + out.totalMs + "ms");
  chk("附带推理链路折叠", out.hasTrace === true);
  chk("带判定徽标", out.hasBadge === true);

  console.log("\n=== 4b. 直接量一次 raw 生成（查长度与 token）===");
  const raw = await ev(`(async () => {
    const r = activeRecord();
    const gen = await localGenerate(
      buildLocalPrompt("我今晚还能继续学吗？", r, judge("疲劳主诉", r, coachEnabled), null),
      { maxNewTokens: 110 });
    const tok = LOCAL_LLM.pipe && LOCAL_LLM.pipe.tokenizer
      ? LOCAL_LLM.pipe.tokenizer.encode(gen.text || "").length : -1;
    return { chars: (gen.text || "").length, tokens: tok, ms: gen.ms,
             head: (gen.text || "").slice(0, 90), tail: (gen.text || "").slice(-40) };
  })()`);
  console.log("  字符:", raw.chars, "| token:", raw.tokens, "| 耗时:", raw.ms, "ms");
  console.log("  开头:", raw.head);
  console.log("  结尾:", raw.tail);
  chk("生成长度受控（≤110 token）", raw.tokens > 0 && raw.tokens <= 118, raw.tokens + " token");

  console.log("\n=== 5. 判定不越权 ===");
  const judgeInfo = await ev(`(() => {
    const r = activeRecord();
    const res = judge("疲劳主诉", r, coachEnabled);
    return { verdict: res.verdict, lastVerdict: STATE.lastVerdict };
  })()`);
  console.log("  规则引擎判定:", judgeInfo.verdict, "| 页面记录:", judgeInfo.lastVerdict);
  chk("页面状态与规则引擎一致", judgeInfo.verdict === judgeInfo.lastVerdict,
      judgeInfo.verdict + " vs " + judgeInfo.lastVerdict);

  console.log("\n=== 6. 后校验：故意喂假数字 ===");
  const vres = await ev(`(() => {
    const r = activeRecord();
    return {
      bad: validateLocalOutput("你的疲劳度是 88%，建议休息。", r, "真性疲劳"),
      good: validateLocalOutput("你的疲劳度是 " + r.厂商指标.疲劳度 + "%。", r, "中性"),
      coach: validateLocalOutput("加油，再撑一下就好了！", r, "真性疲劳")
    };
  })()`);
  console.log("  假数字:", JSON.stringify(vres.bad));
  console.log("  真数字:", JSON.stringify(vres.good));
  console.log("  鼓励语:", JSON.stringify(vres.coach));
  chk("能识别不存在的数字", vres.bad.length > 0);
  chk("真实数字不误报", vres.good.length === 0);
  chk("能识别真性疲劳下的鼓励语", vres.coach.length > 0);

  console.log("\n=== 7. 页面运行时错误 ===");
  chk("无未捕获异常", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  const shot = await cmd("Page.captureScreenshot", { format: "png" });
  if (shot && shot.data) {
    fs.writeFileSync(path.join(__dirname, "..", "shots", "l1_local_chat.png"),
                     Buffer.from(shot.data, "base64"));
    console.log("\n  截图：shots/l1_local_chat.png");
  }

  const passed = checks.filter(c => c.ok).length;
  console.log("\n>>> " + passed + "/" + checks.length + " 通过");
  if (pageErrors.length) console.log("页面异常:", pageErrors.join("\n"));

  ws.close();
  chrome.kill();
  process.exit(passed === checks.length ? 0 : 1);
})().catch(e => { console.error("失败:", e.message); process.exit(1); });
