/**
 * 账号 / 加密存储 端到端验证
 * ------------------------------------------------------------
 * 这个测试要回答的问题不是"界面好不好看"，而是：
 *   1. 密码有没有被明文存下来？
 *   2. 档案数据落盘时是不是密文？
 *   3. 换一个账号，能不能看到上一个人的数据？
 *   4. 密码错了会不会被拦住？
 *   5. 旧版本地数据能不能迁移进来、并清掉明文？
 */
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9351;
const USERDIR = path.join(os.tmpdir(), "cdp_auth_" + Date.now());
const BASE = process.env.BB_BASE || "http://127.0.0.1:8765";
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

  const pageErrors = [];
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.method === "Runtime.exceptionThrown")
      pageErrors.push(((m.params.exceptionDetails.text || "") + " " +
        ((m.params.exceptionDetails.exception || {}).description || "")).slice(0, 200));
  });

  const ev = async (expr, awaitPromise = true) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " +
      ((r.exceptionDetails.exception || {}).description || "").slice(0, 200));
    return r.result && r.result.value;
  };

  /* ================= 1. 首次打开：应停在注册 ================= */
  console.log("=== 1. 首次打开（无任何账号）===");
  // 先塞一份旧版明文数据，用来验证迁移
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(1500);
  await ev(`(() => {
    localStorage.setItem("bbpp.pool.v2", JSON.stringify({
      added: [{ 档案编号:"USER-001", 姓名:"迁移测试", 采集日期:"2026-11-05", 采集时段:"晚上",
                厂商指标:{疲劳度:66,专注潜能:52,压力指数:71},
                语义标签:{疲劳等级:"高",专注等级:"中",压力等级:"高",神经特质:"全脑均衡型"},
                原生指标:{脑力指数:70,脑区均衡度:12} }],
      removed: []
    }));
    localStorage.removeItem("bbpp.migrated.v1");
    indexedDB.deleteDatabase("bbpp.vault");
    return "seeded";
  })()`);
  await sleep(400);
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(2200);

  const first = await ev(`(() => {
    const g = document.getElementById("authGate");
    return {
      gate: !!g,
      mode: g ? (g.querySelector(".authtab.on") || {}).textContent : "",
      pwd2: !!(g && g.querySelector("#authPwd2Wrap") && !g.querySelector("#authPwd2Wrap").classList.contains("hide")),
      mainVisible: !!document.querySelector("#msgs .msg"),
      note: g ? (g.querySelector(".authnote") || {}).textContent.replace(/\\s+/g," ").trim().slice(0,60) : ""
    };
  })()`);
  console.log("  遮罩:", JSON.stringify(first));
  chk("首次打开停在登录遮罩", first.gate === true);
  chk("默认是「新建账号」", /新建/.test(first.mode), first.mode);
  chk("注册态要求确认密码", first.pwd2 === true);
  chk("登录前主界面未渲染", first.mainVisible === false);

  /* ================= 2. 注册账号 ================= */
  console.log("\n=== 2. 注册 alice / 密码 ====================");
  const reg = await ev(`(async () => {
    const r = await __authTest.register("alice", "alice-pass-123");
    return r;
  })()`);
  console.log("  注册:", JSON.stringify({ ok: reg.ok, cost: reg.cost, hasSalt: !!reg.salt, err: reg.error }));
  chk("注册成功", reg.ok === true, reg.error || "");
  chk("返回了随机盐", !!reg.salt && reg.salt.length > 10);
  chk("PBKDF2 确实在算（耗时 > 30ms）", reg.cost > 30, (reg.cost || 0) + "ms");

  /* ================= 3. 库里存的是什么 ================= */
  console.log("\n=== 3. 账号记录里有什么（关键）===");
  const rec = await ev(`(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("bbpp.vault");
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const acc = await new Promise((res, rej) => {
      const tx = db.transaction("accounts", "readonly");
      const q = tx.objectStore("accounts").get("alice");
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    return { keys: Object.keys(acc || {}), acc: acc };
  })()`);
  const accStr = JSON.stringify(rec.acc || {});
  console.log("  字段:", (rec.keys || []).join(", "));
  chk("账号记录不含 password 字段", !("password" in (rec.acc || {})));
  chk("账号记录不含明文密码", accStr.indexOf("alice-pass-123") < 0);
  chk("只存了 salt + verifier", !!rec.acc.salt && !!rec.acc.verifier);
  chk("verifier 不是密码本身", (rec.acc.verifier || "") !== "alice-pass-123");

  /* ================= 4. 登录并迁移旧数据 ================= */
  console.log("\n=== 4. 登录 + 迁移旧明文数据 ===");
  const login = await ev(`(async () => {
    const l = await __authTest.login("alice", "alice-pass-123");
    if(!l.ok) return l;
    const mig = await authMigrateLegacy();
    await __authTest.boot(mig);
    return { ok: true, mig: mig };
  })()`);
  await sleep(1200);
  console.log("  登录:", JSON.stringify(login));
  chk("登录成功", login.ok === true, login.error || "");
  chk("旧数据已迁移", login.mig && login.mig.migrated === true, JSON.stringify(login.mig));

  const afterBoot = await ev(`(() => ({
    gateGone: !document.getElementById("authGate"),
    user: (typeof AUTH !== "undefined") ? AUTH.user : null,
    badge: (document.getElementById("userBox") || {}).textContent,
    pool: allRecords().length,
    hasMigrated: allRecords().some(r => r.档案编号 === "USER-001")
  }))()`);
  console.log("  启动后:", JSON.stringify(afterBoot));
  chk("遮罩已关闭、主界面接管", afterBoot.gateGone === true);
  chk("顶栏显示当前账号", /alice/.test(afterBoot.badge || ""), afterBoot.badge);
  chk("迁移来的档案在池子里", afterBoot.hasMigrated === true, "池内 " + afterBoot.pool + " 份");

  /* ================= 5. 明文是否被清除 / 数据是否加密 ================= */
  console.log("\n=== 5. 落盘形态（关键）===");
  await sleep(600);
  const disk = await ev(`(async () => {
    const legacy = localStorage.getItem("bbpp.pool.v2");
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("bbpp.vault");
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const all = await new Promise((res, rej) => {
      const tx = db.transaction("data", "readonly");
      const q = tx.objectStore("data").getAll();
      q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error);
    });
    const blob = JSON.stringify(all);
    return {
      legacyGone: legacy === null,
      rows: all.length,
      isCipher: !!(all[0] && all[0].ct),
      hasPlainName: blob.indexOf("迁移测试") >= 0,
      hasPlainId: blob.indexOf("USER-001") >= 0,
      bytes: blob.length
    };
  })()`);
  console.log("  落盘:", JSON.stringify(disk));
  chk("旧明文键已删除", disk.legacyGone === true);
  chk("档案以密文形式存储", disk.isCipher === true);
  chk("密文中看不到姓名", disk.hasPlainName === false);
  chk("密文中看不到档案编号", disk.hasPlainId === false);

  /* ================= 6. 密码错误 ================= */
  console.log("\n=== 6. 密码错误 ===");
  const wrong = await ev(`(async () => {
    authLogout();
    const r = await __authTest.login("alice", "wrong-password");
    return r;
  })()`);
  console.log("  错误密码:", JSON.stringify(wrong));
  chk("错误密码被拒绝", wrong.ok === false, wrong.error);

  /* ================= 7. 数据隔离：换一个账号 ================= */
  console.log("\n=== 7. 换账号，看能不能看到 alice 的数据 ===");
  const bob = await ev(`(async () => {
    const r = await __authTest.register("bob", "bob-pass-456");
    return r;
  })()`);
  chk("bob 注册成功", bob.ok === true, bob.error || "");

  const bobView = await ev(`(async () => {
    const l = await __authTest.login("bob", "bob-pass-456");
    if(!l.ok) return { ok:false, err:l.error };
    await __authTest.boot({ migrated:false });
    return {
      ok: true,
      user: AUTH.user,
      hasAliceRecord: allRecords().some(r => r.档案编号 === "USER-001"),
      hasAliceName: allRecords().some(r => r.姓名 === "迁移测试"),
      added: (typeof _overlay !== "undefined") ? _overlay.added.length : -1
    };
  })()`);
  await sleep(600);
  console.log("  bob 视角:", JSON.stringify(bobView));
  chk("bob 登录成功", bobView.ok === true);
  chk("bob 看不到 alice 的档案", bobView.hasAliceRecord === false);
  chk("bob 看不到 alice 的姓名", bobView.hasAliceName === false);
  chk("bob 的叠加层是空的", bobView.added === 0, "added=" + bobView.added);

  /* ================= 8. 切回 alice，数据还在 ================= */
  console.log("\n=== 8. 切回 alice，数据应当还在 ===");
  const back = await ev(`(async () => {
    authLogout();
    const l = await __authTest.login("alice", "alice-pass-123");
    if(!l.ok) return { ok:false, err:l.error };
    await __authTest.boot({ migrated:false });
    return {
      ok: true,
      hasOwn: allRecords().some(r => r.档案编号 === "USER-001"),
      pool: allRecords().length
    };
  })()`);
  await sleep(600);
  console.log("  回到 alice:", JSON.stringify(back));
  chk("alice 重新登录成功", back.ok === true);
  chk("alice 的档案完好", back.hasOwn === true, "池内 " + back.pool + " 份");

  /* ================= 9. 无异常 ================= */
  console.log("\n=== 9. 运行时 ===");
  chk("无未捕获异常", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  const shot1 = await cmd("Page.captureScreenshot", { format: "png" });
  if (shot1 && shot1.data) {
    fs.writeFileSync(path.join(__dirname, "..", "shots", "a2_logged_in.png"),
                     Buffer.from(shot1.data, "base64"));
  }

  // 退出后拍登录页
  await ev(`(() => { authLogout(); return "ok"; })()`);
  await sleep(700);
  const shot2 = await cmd("Page.captureScreenshot", { format: "png" });
  if (shot2 && shot2.data) {
    fs.writeFileSync(path.join(__dirname, "..", "shots", "a1_authgate.png"),
                     Buffer.from(shot2.data, "base64"));
  }

  const passed = checks.filter(c => c.ok).length;
  console.log("\n>>> " + passed + "/" + checks.length + " 通过");
  if (pageErrors.length) console.log("页面异常:", pageErrors.join("\n"));

  ws.close();
  chrome.kill();
  process.exit(passed === checks.length ? 0 : 1);
})().catch(e => { console.error("失败:", e.message); process.exit(1); });
