/* ============================================================
   账号管理控制台（管理员）
   ------------------------------------------------------------
   为什么不是新开一个页签：页签数量是固定的（4 个主视图 + 工程细节）。
   账号是"整个应用"级别的东西，不属于任何单个视图，所以放在顶栏
   用户名上，点开就是一个浮层。

   权限模型（本机场景能做到的上限）：
     管理员  —— 管账号：新建 / 停用 / 授权 / 删除 / 看审计日志
     管理员  —— **看不到别人的档案内容**，因为密钥由各自密码派生。
                面板上会直说这一点，而不是拿"管理员"三个字唬人。
   ============================================================ */

let _acctTab = "self";
let _acctPendingDel = "";
let _acctMsg = "";

function _acctEsc(s){
  return String(s == null ? "" : s).replace(/[<>&"]/g,
    c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
}

function _acctTime(ts){
  if (!ts) return "—";
  const d = new Date(ts);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function _acctAgo(ts){
  if (!ts) return "从未";
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return "刚刚";
  if (s < 3600) return Math.floor(s / 60) + " 分钟前";
  if (s < 86400) return Math.floor(s / 3600) + " 小时前";
  return Math.floor(s / 86400) + " 天前";
}

/* 只数"有几份密文"，不解密 —— 面板上要说清楚这是元信息 */
async function _acctDataCount(username){
  try {
    const keys = await _kvKeys(AUTH.storeData);
    return keys.filter(k => String(k).startsWith(username + ":")).length;
  } catch (e) { return 0; }
}

const AUDIT_LABEL = {
  "login.ok": "登录成功",
  "login.fail": "登录失败",
  "login.blocked": "登录被拒",
  "logout": "退出登录",
  "account.create": "新建账号",
  "account.delete": "删除账号",
  "account.disable": "停用账号",
  "account.enable": "启用账号",
  "role.set": "变更角色",
  "role.migrate": "角色迁移",
  "password.change": "修改密码"
};

/* ---------- 打开 / 关闭 ---------- */
async function showAccountConsole(tab){
  _acctTab = tab || "self";
  _acctPendingDel = "";
  _acctMsg = "";

  let gate = document.getElementById("acctGate");
  if (!gate) {
    gate = document.createElement("div");
    gate.className = "acctgate";
    gate.id = "acctGate";
    document.body.appendChild(gate);
    gate.addEventListener("click", e => { if (e.target === gate) closeAccountConsole(); });
  }

  gate.innerHTML = `<div class="acctcard"><div class="acctload">读取账号信息…</div></div>`;
  await renderAccountConsole();
}

function closeAccountConsole(){
  const g = document.getElementById("acctGate");
  if (g) g.remove();
}

async function renderAccountConsole(){
  const gate = document.getElementById("acctGate");
  if (!gate) return;
  if (!AUTH.ready) { closeAccountConsole(); return; }

  const isAdm = authIsAdmin();
  const self = await authSelfInfo();

  const tabBtn = (k, name) =>
    `<button class="accttab ${_acctTab === k ? "on" : ""}" data-tab="${k}">${name}</button>`;

  const body = _acctTab === "admin" && isAdm
    ? await _acctAdminHtml()
    : _acctSelfHtml(self);

  gate.innerHTML = `<div class="acctcard">
    <div class="accthead">
      <div>
        <h2>账号管理</h2>
        <p>本机账号与加密档案 · 数据不出这台电脑</p>
      </div>
      <button class="acctx" id="acctClose" title="关闭">✕</button>
    </div>
    <div class="accttabs">
      ${tabBtn("self", "我的账号")}
      ${isAdm ? tabBtn("admin", "账号管理 · 管理员") : ""}
      <span class="acctrole">当前身份：<b>${ROLE_TEXT[self ? self.role : "member"]}</b></span>
    </div>
    ${_acctMsg ? `<div class="acctmsg">${_acctMsg}</div>` : ""}
    <div class="acctbody">${body}</div>
  </div>`;

  document.getElementById("acctClose").onclick = closeAccountConsole;
  gate.querySelectorAll(".accttab").forEach(b => {
    b.onclick = () => { _acctTab = b.dataset.tab; _acctPendingDel = ""; _acctMsg = ""; renderAccountConsole(); };
  });
  _bindAcctEvents();
}

/* ---------- 我的账号 ---------- */
function _acctSelfHtml(s){
  if (!s) return `<div class="acctload">未登录</div>`;
  const lvl = s.role === "admin" ? "管理员" : "普通成员";
  return `
  <div class="acctgrid">
    <div class="acctkv"><span>账号</span><b>${_acctEsc(s.username)}</b></div>
    <div class="acctkv"><span>角色</span><b>${lvl}</b></div>
    <div class="acctkv"><span>创建于</span><b>${_acctTime(s.createdAt)}</b></div>
    <div class="acctkv"><span>上次登录</span><b>${_acctTime(s.lastLogin)}</b></div>
    <div class="acctkv"><span>累计登录</span><b>${s.loginCount} 次</b></div>
    <div class="acctkv"><span>加密档案</span><b>${s.dataFiles} 份 · ${Math.max(1, Math.round(s.bytes / 1024))} KB</b></div>
  </div>

  <div class="acctsec">修改密码</div>
  <p class="acctnote">改密会把本账号所有档案用新密钥<b>重新加密</b>，不会丢数据。若中途任一份解不开，会整体中止、原数据不动。</p>
  <div class="acctform">
    <input id="acOld" type="password" placeholder="原密码" autocomplete="current-password">
    <input id="acNew" type="password" placeholder="新密码（≥6 位）" autocomplete="new-password">
    <input id="acNew2" type="password" placeholder="再输一次" autocomplete="new-password">
    <button class="acbtn" data-act="chpwd">改密</button>
  </div>

  <div class="acctsec">存储状态</div>
  <p class="acctnote">
    加密方式：PBKDF2-SHA256（${AUTH.kdfIter} 轮）派生密钥 → AES-GCM 加密，密文写入
    <code>${AUTH.degraded ? "localStorage（降级）" : "IndexedDB"}</code>。
    本机只保存盐值与校验值，<b>不保存密码</b>；忘记密码不可恢复。
  </p>`;
}

/* ---------- 管理员视角 ---------- */
async function _acctAdminHtml(){
  const list = await authListAccounts();
  const rows = [];
  for (const a of list) {
    const n = await _acctDataCount(a.username);
    const self = a.username === AUTH.user;
    const pending = _acctPendingDel === a.username;

    let ops = "";
    if (pending) {
      ops = `<span class="acctwarn">删除后密文不可恢复</span>
             <button class="acbtn danger" data-act="del2" data-u="${_acctEsc(a.username)}">确认删除</button>
             <button class="acbtn ghost" data-act="delx">取消</button>`;
    } else if (self) {
      ops = `<span class="acctdim">当前登录</span>`;
    } else {
      ops = `<button class="acbtn ghost" data-act="role" data-u="${_acctEsc(a.username)}">${a.role === "admin" ? "降为成员" : "设为管理员"}</button>
             <button class="acbtn ghost" data-act="toggle" data-u="${_acctEsc(a.username)}">${a.disabled ? "启用" : "停用"}</button>
             <button class="acbtn danger" data-act="del" data-u="${_acctEsc(a.username)}">删除</button>`;
    }

    rows.push(`<tr class="${a.disabled ? "off" : ""}">
      <td><b>${_acctEsc(a.username)}</b>${self ? ' <span class="accttag">我</span>' : ""}</td>
      <td><span class="acctrole2 ${a.role}">${ROLE_TEXT[a.role]}</span></td>
      <td>${a.disabled ? '<span class="acctoff">已停用</span>' : "正常"}</td>
      <td>${n} 份</td>
      <td>${_acctAgo(a.lastLogin)}</td>
      <td class="acctops">${ops}</td>
    </tr>`);
  }

  const audit = await authAuditList(12);
  const auditRows = audit.length
    ? audit.map(x => `<li><span class="at">${_acctTime(x.ts)}</span>
        <span class="aa">${AUDIT_LABEL[x.action] || x.action}</span>
        <span class="au">${_acctEsc(x.target)}</span>
        <span class="an">${_acctEsc(x.note)}</span></li>`).join("")
    : `<li class="acctdim">暂无记录</li>`;

  return `
  <div class="acctsec">新建账号</div>
  <div class="acctform">
    <input id="acUser" placeholder="用户名（2–24 字符）" autocomplete="off">
    <input id="acPwd" type="password" placeholder="初始密码（≥6 位）" autocomplete="new-password">
    <select id="acRole">
      <option value="member">普通成员</option>
      <option value="admin">管理员</option>
    </select>
    <button class="acbtn" data-act="create">新建</button>
  </div>
  <p class="acctnote">初始密码由你口头/当面告知对方。系统<b>不保存密码</b>，所以也没有"重置密码"——
  忘记密码只能删号重建（数据一并清除）。这是加密的直接后果。</p>

  <div class="acctsec">本机账号（${list.length}）</div>
  <table class="accttable">
    <thead><tr><th>账号</th><th>角色</th><th>状态</th><th>密文</th><th>上次登录</th><th>操作</th></tr></thead>
    <tbody>${rows.join("")}</tbody>
  </table>
  <p class="acctnote">
    「密文」列只能数<b>有几份加密记录</b>，看不到内容 —— 每份数据的密钥由<b>各自账号的密码</b>派生，
    管理员没有对方密码，数学上也解不开。这不是偷懒，是这套方案的安全性质。
  </p>

  <div class="acctsec">审计日志（最近 12 条）</div>
  <ul class="auditlist">${auditRows}</ul>`;
}

/* ---------- 事件绑定（委托，避免用户名转义问题） ---------- */
function _bindAcctEvents(){
  const gate = document.getElementById("acctGate");
  if (!gate) return;

  gate.querySelectorAll("[data-act]").forEach(btn => {
    btn.onclick = async () => {
      const act = btn.dataset.act;
      const u = btn.dataset.u || "";
      _acctMsg = "";

      if (act === "chpwd") {
        const o = (document.getElementById("acOld") || {}).value || "";
        const n = (document.getElementById("acNew") || {}).value || "";
        const n2 = (document.getElementById("acNew2") || {}).value || "";
        if (n !== n2) { _acctMsg = err("两次输入的新密码不一致"); await renderAccountConsole(); return; }
        btn.disabled = true; btn.textContent = "处理中…";
        const r = await authChangePassword(o, n);
        if (!r.ok) { _acctMsg = err(r.error); await renderAccountConsole(); return; }
        _acctMsg = ok(`密码已更新，${r.reencrypted} 份档案已用新密钥重新加密`);
        await renderAccountConsole();
        return;
      }

      if (act === "create") {
        const un = (document.getElementById("acUser") || {}).value || "";
        const pw = (document.getElementById("acPwd") || {}).value || "";
        const role = (document.getElementById("acRole") || {}).value || "member";
        btn.disabled = true; btn.textContent = "处理中…";
        const r = await authRegister(un, pw, { role });
        _acctMsg = r.ok ? ok(`已创建 ${un}（${ROLE_TEXT[r.role]}）`) : err(r.error);
        await renderAccountConsole();
        return;
      }

      if (act === "role") {
        const acc = (await authListAccounts()).find(x => x.username === u);
        const r = await authSetRole(u, acc && acc.role === "admin" ? "member" : "admin");
        _acctMsg = r.ok ? ok(`已更新 ${u} 的角色`) : err(r.error);
        await renderAccountConsole();
        return;
      }

      if (act === "toggle") {
        const acc = (await authListAccounts()).find(x => x.username === u);
        const r = await authSetDisabled(u, !(acc && acc.disabled));
        _acctMsg = r.ok ? ok(`已${acc && acc.disabled ? "启用" : "停用"} ${u}`) : err(r.error);
        await renderAccountConsole();
        return;
      }

      if (act === "del") { _acctPendingDel = u; await renderAccountConsole(); return; }
      if (act === "delx") { _acctPendingDel = ""; await renderAccountConsole(); return; }

      if (act === "del2") {
        const r = await authDeleteAccount(u);
        _acctMsg = r.ok ? ok(`已删除 ${u}，同时清除 ${r.removed} 份加密数据`) : err(r.error);
        _acctPendingDel = "";
        await renderAccountConsole();
        return;
      }
    };
  });

  function ok(t){ return `<div class="am ok">✓ ${t}</div>`; }
  function err(t){ return `<div class="am bad">✕ ${t}</div>`; }
}
