/**
 * 账号管理（管理员）端到端验证
 * ------------------------------------------------------------
 * 要回答的问题：
 *   1. 第一个账号是否自动成为管理员？
 *   2. 管理员能否新建 / 授权 / 停用 / 删除账号？
 *   3. 会不会把自己删掉、把最后一个管理员降级（锁死自己）？
 *   4. 停用后还能不能登录？
 *   5. 管理员能不能看到别人的档案内容？（答案必须是不能）
 *   6. 改密之后旧密码失效、新密码可用、数据不丢？
 *   7. 普通成员打开控制台，看不到管理入口？
 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const os = require("os");
const path = require("path");

const CHROME = "C:\\Users\\i\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe";
const PORT = 9353;
const USERDIR = path.join(os.tmpdir(), "cdp_admin_" + Date.now());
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
  checks.push({ name, ok: !!cond });
  console.log((cond ? "  ✅ " : "  ❌ ") + name + (detail !== undefined ? "  → " + detail : ""));
};

(async () => {
  const chrome = spawn(CHROME, [
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + USERDIR,
    "--window-size=1280,900", "--window-position=40,40",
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

  const errors = [];
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.method === "Runtime.exceptionThrown")
      errors.push(((m.params.exceptionDetails.text || "") + " " +
        ((m.params.exceptionDetails.exception || {}).description || "")).slice(0, 200));
  });

  const ev = async (expr, awaitPromise = true) => {
    const r = await cmd("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " +
      ((r.exceptionDetails.exception || {}).description || "").slice(0, 200));
    return r.result && r.result.value;
  };

  const waitFor = async (expr, ms = 4000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await ev(expr, false)) return true; } catch (e) {}
      await sleep(150);
    }
    return false;
  };

  /* ---------- 0. 干净环境 ---------- */
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(1500);
  await ev(`(async () => {
    localStorage.clear();
    await new Promise(res => { const r = indexedDB.deleteDatabase("bbpp.vault");
      r.onsuccess = r.onerror = r.onblocked = () => res(); });
    return "clean";
  })()`);
  await cmd("Page.navigate", { url: BASE + "/index.html?__test=1" });
  await sleep(2200);

  /* ---------- 1. 第一个账号自动是管理员 ---------- */
  console.log("=== 1. 第一个账号的角色 ===");
  const reg1 = await ev(`(async () => await __authTest.register("admin1", "admin-pass-1"))()`);
  chk("注册成功", reg1.ok === true, reg1.error || "");
  chk("首个账号自动成为管理员", reg1.role === "admin", reg1.role);

  await ev(`(async () => { await __authTest.login("admin1", "admin-pass-1"); await __authTest.boot({migrated:false}); return 1; })()`);
  await sleep(800);

  const me1 = await ev(`(async () => await __authTest.me())()`);
  chk("登录后身份是管理员", me1 && me1.role === "admin", me1 && me1.role);

  /* ---------- 2. 顶栏入口与控制台 ---------- */
  console.log("\n=== 2. 账号管理入口 ===");
  const ui1 = await ev(`(() => {
    const b = document.getElementById("uOpen");
    if (b) b.click();
    return { btn: !!b, role: (document.querySelector("#uOpen .urole") || {}).textContent || "" };
  })()`);
  chk("顶栏有账号入口", ui1.btn === true);
  chk("顶栏显示角色标签", /管理员/.test(ui1.role), ui1.role);

  const opened = await waitFor(`!!document.querySelector("#acctGate .acctcard")`);
  chk("控制台能打开", opened);
  const tabs = await ev(`(() => ({
    tabs: document.querySelectorAll("#acctGate .accttab").length,
    labels: [...document.querySelectorAll("#acctGate .accttab")].map(b => b.textContent.trim()),
    self: (document.querySelector("#acctGate .acctgrid") || {}).textContent || ""
  }))()`);
  chk("管理员看到两个页签", tabs.tabs === 2, tabs.labels.join(" / "));
  chk("「我的账号」显示身份", /管理员/.test(tabs.self), tabs.self.replace(/\s+/g, " ").slice(0, 40));

  /* ---------- 3. 新建账号 ---------- */
  console.log("\n=== 3. 新建普通成员 ===");
  const created = await ev(`(async () => {
    document.querySelector('.accttab[data-tab="admin"]').click();
    await new Promise(r => setTimeout(r, 400));
    document.getElementById("acUser").value = "bob";
    document.getElementById("acPwd").value = "bob-pass-123";
    document.getElementById("acRole").value = "member";
    const btns = [...document.querySelectorAll('#acctGate [data-act="create"]')];
    btns[0].click();
    await new Promise(r => setTimeout(r, 700));
    const list = await __authTest.accounts();
    return { n: list.length, bob: list.find(a => a.username === "bob") || null,
             msg: (document.querySelector("#acctGate .acctmsg") || {}).textContent || "" };
  })()`);
  chk("账号数变成 2", created.n === 2, created.n);
  chk("新账号角色是普通成员", created.bob && created.bob.role === "member", created.bob && created.bob.role);

  /* ---------- 4. 授权 / 降级 ---------- */
  console.log("\n=== 4. 角色变更 ===");
  const roleUp = await ev(`(async () => await __authTest.setRole("bob", "admin"))()`);
  chk("可以设为管理员", roleUp.ok === true, roleUp.error || "");
  const roleBack = await ev(`(async () => await __authTest.setRole("bob", "member"))()`);
  chk("可以降回成员", roleBack.ok === true, roleBack.error || "");

  const lastAdmin = await ev(`(async () => await __authTest.setRole("admin1", "member"))()`);
  chk("唯一管理员不能自我降级", lastAdmin.ok === false && /唯一/.test(lastAdmin.error || ""), lastAdmin.error);

  /* ---------- 5. 停用 / 启用 ---------- */
  console.log("\n=== 5. 停用与登录拦截 ===");
  const dis = await ev(`(async () => await __authTest.setDisabled("bob", true))()`);
  chk("可以停用账号", dis.ok === true, dis.error || "");
  const loginDisabled = await ev(`(async () => await __authTest.login("bob", "bob-pass-123"))()`);
  chk("停用后登录被拒", loginDisabled.ok === false && /停用/.test(loginDisabled.error || ""), loginDisabled.error);

  const disSelf = await ev(`(async () => await __authTest.setDisabled("admin1", true))()`);
  chk("不能停用自己", disSelf.ok === false, disSelf.error);

  const en = await ev(`(async () => await __authTest.setDisabled("bob", false))()`);
  chk("可以重新启用", en.ok === true, en.error || "");
  const loginBack = await ev(`(async () => await __authTest.login("bob", "bob-pass-123"))()`);
  chk("启用后能登录", loginBack.ok === true, loginBack.error || "");
  chk("成员登录后角色是 member", loginBack.role === "member", loginBack.role);

  /* 成员视角：看不到管理页签 */
  await ev(`(async () => { document.getElementById("uOpen").click(); return 1; })()`);
  await sleep(600);
  const memberView = await ev(`(() => ({
    tabs: document.querySelectorAll("#acctGate .accttab").length,
    hasAdmin: !!document.querySelector('.accttab[data-tab="admin"]')
  }))()`);
  chk("成员看不到管理页签", memberView.tabs === 1 && memberView.hasAdmin === false, JSON.stringify(memberView));

  /* ---------- 6. 管理员看不到别人的档案内容 ---------- */
  console.log("\n=== 6. 权限边界（关键）===");
  await ev(`(() => { if (typeof closeAccountConsole === "function") closeAccountConsole(); return 1; })()`);
  await ev(`(async () => { __authTest.logout(); return 1; })()`);
  await sleep(700);
  await ev(`(async () => { await __authTest.login("admin1", "admin-pass-1"); await __authTest.boot({migrated:false}); return 1; })()`);
  await sleep(700);
  await ev(`(async () => { document.getElementById("uOpen").click(); return 1; })()`);
  await sleep(600);
  await ev(`(async () => { document.querySelector('.accttab[data-tab="admin"]').click(); await new Promise(r => setTimeout(r, 500)); return 1; })()`);

  const adminView = await ev(`(() => {
    const card = document.querySelector("#acctGate");
    const rows = [...card.querySelectorAll(".accttable tbody tr")];
    return {
      rows: rows.length,
      hasDataBtn: /查看档案|数据内容|导出/.test(card.textContent),
      note: (card.querySelector(".acctnote:last-of-type") || {}).textContent || "",
      cells: rows.map(r => r.textContent.replace(/\\s+/g, " ").trim().slice(0, 40))
    };
  })()`);
  chk("能看到两个账号", adminView.rows === 2, adminView.rows);
  chk("没有「查看他人档案」的按钮", adminView.hasDataBtn === false);
  chk("明说密钥隔离", /解不开|看不到内容|密钥/.test(adminView.note), adminView.note.replace(/\s+/g, " ").slice(0, 46));

  /* ---------- 7. 删除账号 ---------- */
  console.log("\n=== 7. 删除账号 ===");
  const delSelf = await ev(`(async () => await __authTest.del("admin1"))()`);
  chk("不能删除自己", delSelf.ok === false, delSelf.error);

  const delBob = await ev(`(async () => await __authTest.del("bob"))()`);
  chk("可以删除其他账号", delBob.ok === true, delBob.error || "");
  const afterDel = await ev(`(async () => {
    const list = await __authTest.accounts();
    return { n: list.length, hasBob: list.some(a => a.username === "bob") };
  })()`);
  chk("删除后账号数回落", afterDel.n === 1 && afterDel.hasBob === false, JSON.stringify(afterDel));
  const loginGone = await ev(`(async () => await __authTest.login("bob", "bob-pass-123"))()`);
  chk("删除后无法登录", loginGone.ok === false && /不存在/.test(loginGone.error || ""), loginGone.error);

  /* ---------- 8. 改密 ---------- */
  console.log("\n=== 8. 修改密码 ===");
  const badOld = await ev(`(async () => await __authTest.chpwd("wrong-old", "new-pass-456"))()`);
  chk("原密码错误被拒", badOld.ok === false && /原密码/.test(badOld.error || ""), badOld.error);

  const chpwd = await ev(`(async () => await __authTest.chpwd("admin-pass-1", "new-pass-456"))()`);
  chk("改密成功", chpwd.ok === true, chpwd.error || "");
  chk("返回重加密份数", typeof chpwd.reencrypted === "number", chpwd.reencrypted);

  await ev(`(async () => { __authTest.logout(); return 1; })()`);
  await sleep(700);
  const oldPwd = await ev(`(async () => await __authTest.login("admin1", "admin-pass-1"))()`);
  chk("旧密码已失效", oldPwd.ok === false, oldPwd.error);
  const newPwd = await ev(`(async () => await __authTest.login("admin1", "new-pass-456"))()`);
  chk("新密码可用", newPwd.ok === true, newPwd.error || "");

  /* ---------- 9. 审计日志 ---------- */
  console.log("\n=== 9. 审计日志 ===");
  const audit = await ev(`(async () => await __authTest.audit(50))()`);
  const acts = (audit || []).map(x => x.action);
  chk("有审计记录", (audit || []).length >= 6, (audit || []).length);
  ["account.create", "role.set", "account.disable", "account.delete", "password.change", "login.fail"]
    .forEach(a => chk("记录了 " + a, acts.includes(a)));
  chk("审计不含密码", JSON.stringify(audit).indexOf("new-pass-456") < 0);

  console.log("\n=== 运行时异常 ===");
  console.log(errors.length ? errors : "无");

  const ok = checks.every(c => c.ok) && errors.length === 0;
  console.log("\n>>> " + (ok ? "账号管理端到端全部通过" : "存在未通过项"));
  ws.close(); chrome.kill();
  process.exit(ok ? 0 : 1);
})();
