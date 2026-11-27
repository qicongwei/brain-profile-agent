/* 验证「推理模态与模型接入」UI 是否真的渲染并可用（此前 modeBox 容器缺失，整段是死代码） */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PAGE = "file:///C:/Users/i/WorkBuddy/2026-10-29-13-52-34/index.html?__test=1";
const PORT = 9371;
const USERDIR = path.join(os.tmpdir(), "cdpm_" + Date.now());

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
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const chrome = spawn(CHROME, ["--headless=new", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT, "--user-data-dir=" + USERDIR, "--window-size=1400,1000", "about:blank"], { stdio: "ignore" });

  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("/json/version"); break; } catch (e) { await sleep(300); } }
  if (!ver) { console.log("CHROME_START_FAIL"); chrome.kill(); process.exit(1); }

  const targets = await getJSON("/json/list");
  const page = targets.find(t => t.type === "page");
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  const errors = [];
  let msgId = 0; const pending = {};
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending[m.id]) { pending[m.id](m.result || m.error); delete pending[m.id]; }
    if (m.method === "Runtime.exceptionThrown")
      errors.push("pageerror: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  });
  const call = (m, p) => new Promise(r => { const id = ++msgId; pending[id] = r; ws.send({ id, method: m, params: p || {} }); });
  await call("Runtime.enable"); await call("Page.enable");
  await call("Page.navigate", { url: PAGE });

  /* --- 测试登录：注册/登录 tester 后解锁数据，再跑后续断言 --- */
  await sleep(1700);
  await call("Runtime.evaluate", {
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

  await sleep(1500);

  const ev = async e => {
    const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || "").slice(0, 160) };
    return r ? r.result.value : null;
  };

  // 切到「提示词工程」
  await ev(`switchView("prompt"); "ok"`);
  await sleep(500);

  const before = await ev(`(() => {
    const b = document.getElementById("modeBox");
    return {
      exists: !!b,
      kids: b ? b.children.length : -1,
      segs: b ? b.querySelectorAll(".mseg").length : -1,
      cfgHidden: (() => { const c = document.getElementById("llmCfg"); return c ? c.classList.contains("hide") : null; })(),
      badge: (() => { const m = document.getElementById("modeBadge"); return m ? m.textContent.trim() : null; })()
    };
  })()`);

  // 点「在线大模型」
  await ev(`(() => {
    const b = document.querySelectorAll("#modeBox .mseg");
    if (b[1]) b[1].click();
    return "ok";
  })()`);
  await sleep(400);

  const after = await ev(`(() => {
    const c = document.getElementById("llmCfg");
    const g = id => document.getElementById(id);
    return {
      cfgHidden: c ? c.classList.contains("hide") : null,
      hasBase: !!g("llmBase"), hasModel: !!g("llmModel"), hasKey: !!g("llmKey"),
      baseVal: g("llmBase") ? g("llmBase").value : "",
      modelVal: g("llmModel") ? g("llmModel").value : "",
      keyType: g("llmKey") ? g("llmKey").type : "",
      presets: g("llmPreset") ? g("llmPreset").options.length : -1,
      badge: (() => { const m = document.getElementById("modeBadge"); return m ? m.textContent.trim() : null; })()
    };
  })()`);

  // 填 Key 后徽章应变为「在线模式 · 模型名」
  await ev(`(() => {
    const k = document.getElementById("llmKey");
    if (k) { k.value = "sk-test-123"; k.dispatchEvent(new Event("input")); }
    return "ok";
  })()`);
  await sleep(300);

  const withKey = await ev(`(() => { const m = document.getElementById("modeBadge"); return m ? m.textContent.trim() : null; })()`);

  console.log("=== 渲染前（应已存在容器与两个按钮）===");
  console.log(JSON.stringify(before, null, 1));
  console.log("\n=== 切到在线后 ===");
  console.log(JSON.stringify(after, null, 1));
  console.log("\n填入 Key 后徽章:", withKey);
  console.log("\n=== 切到本地大模型 ===");
  const localMode = await ev(`(() => {
    document.querySelector('.mseg[data-mode="local"]').click();
    const lc = document.getElementById("localCfg");
    return {
      cfgHidden: lc ? lc.classList.contains("hide") : null,
      badge: (document.getElementById("modeBadge") || {}).textContent || "",
      hasSel: !!document.getElementById("lmSel"),
      hasDev: !!document.getElementById("lmDev"),
      hasLoad: !!document.getElementById("lmLoad"),
      onlineHidden: (() => {
        const c = document.getElementById("llmCfg");
        return c ? c.classList.contains("hide") : null;
      })()
    };
  })()`);
  console.log(JSON.stringify(localMode, null, 1));

  console.log("\n运行时错误:", errors.length ? errors.slice(0, 3) : "无");

  const ok = errors.length === 0
    && before.exists && before.segs === 3 && before.cfgHidden === true
    && /离线/.test(before.badge || "")
    && after.cfgHidden === false
    && after.hasBase && after.hasModel && after.hasKey
    && after.keyType === "password"
    && after.presets >= 4
    && /在线模式/.test(withKey || "")
    && localMode.cfgHidden === false && localMode.hasSel && localMode.hasDev
    && localMode.hasLoad && localMode.onlineHidden === true
    && /本地模型/.test(localMode.badge || "");

  console.log("\n>>> " + (ok ? "推理模态 UI 已接通：离线 / 在线 / 本地模型三种可切，配置项可填，徽章联动" : "存在问题，见上方明细"));
  ws.close(); chrome.kill();
})();
