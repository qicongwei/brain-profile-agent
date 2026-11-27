/* ============================================================
   账号与本地加密存储（Auth + Vault）
   ------------------------------------------------------------
   要解决的问题：
     一台电脑可能被多人共用。加登录不是为了"连服务器验证"，
     而是为了 ① 各自档案分开 ② 密码是解密钥匙，别人翻不到。

   安全边界（必须说清楚，不装作比实际更强）：
     - 没有服务器，所有验证都在本机做
     - 密码**不存明文，也不存哈希**，只存 salt 与校验值
     - 档案数据用 AES-GCM 加密后落盘；密钥由密码经 PBKDF2 派生
     - 因此：忘记密码 = 数据打不开（没有任何后门，这是特性不是缺陷）
     - 也正因如此，能防"别人翻 localStorage/IndexedDB"，防不了
       "在你已经登录、人离开没锁屏"这类情况 —— 这不是加密能解决的

   存储：
     优先 IndexedDB（容量大、可存二进制密文）；
     若环境不支持（如某些 file:// 场景），自动降级到 localStorage，
     接口不变，只是容量小。
   ============================================================ */

const AUTH = {
  dbName: "bbpp.vault",
  dbVer: 2,             // v2：新增 audit 审计表（v1 只有 accounts / data）
  storeAcc: "accounts",
  storeData: "data",
  storeAudit: "audit",
  kdfIter: 310000,
  user: null,
  role: null,           // "admin" | "member"
  encKey: null,
  ready: false,
  degraded: ""          // "" | "localStorage"
};

const ROLE_TEXT = { admin: "管理员", member: "普通成员" };

/* ---------- 编解码小工具 ---------- */
function _b64(buf){
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
function _unb64(str){
  const s = atob(str);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

/* ---------- IndexedDB 薄封装（带 localStorage 降级） ---------- */
let _db = null;
let _idbDead = false;

function _idbOpen(){
  if (_db) return Promise.resolve(_db);
  if (_idbDead) return Promise.reject(new Error("idb disabled"));
  return new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open(AUTH.dbName, AUTH.dbVer); }
    catch (e) { _idbDead = true; return rej(e); }
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(AUTH.storeAcc))
        db.createObjectStore(AUTH.storeAcc, { keyPath: "username" });
      if (!db.objectStoreNames.contains(AUTH.storeData))
        db.createObjectStore(AUTH.storeData);
      // 审计表：自增主键，只追加不修改
      if (!db.objectStoreNames.contains(AUTH.storeAudit))
        db.createObjectStore(AUTH.storeAudit, { keyPath: "id", autoIncrement: true });
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => { _idbDead = true; rej(r.error); };
    r.onblocked = () => { _idbDead = true; rej(new Error("idb blocked")); };
  });
}

function _lsKey(store, key){ return "bbpp.vault." + store + "." + key; }

async function _kvGet(store, key){
  try {
    const db = await _idbOpen();
    return await new Promise((res, rej) => {
      const tx = db.transaction(store, "readonly");
      const rq = tx.objectStore(store).get(key);
      rq.onsuccess = () => res(rq.result === undefined ? null : rq.result);
      rq.onerror = () => rej(rq.error);
    });
  } catch (e) {
    AUTH.degraded = "localStorage";
    try {
      const raw = localStorage.getItem(_lsKey(store, key));
      return raw ? JSON.parse(raw) : null;
    } catch (e2) { return null; }
  }
}

async function _kvPut(store, key, val){
  try {
    const db = await _idbOpen();
    await new Promise((res, rej) => {
      const tx = db.transaction(store, "readwrite");
      const os = tx.objectStore(store);
      // accounts 的 keyPath 是 username，主键从对象里取，不能再传第二个参数
      // （传了会抛 DataError，然后被 catch 吞掉、静默降级到 localStorage —— 踩过）
      if (os.keyPath) os.put(val); else os.put(val, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) {
    AUTH.degraded = "localStorage";
    try {
      const lsKey = (key === null || key === undefined)
        ? (Date.now() + "." + Math.random().toString(36).slice(2, 7))
        : key;
      localStorage.setItem(_lsKey(store, lsKey), JSON.stringify(val));
    } catch (e2) {}
  }
}

async function _kvDel(store, key){
  try {
    const db = await _idbOpen();
    await new Promise((res, rej) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);   // keyPath store 传主键值也可以
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) {
    try { localStorage.removeItem(_lsKey(store, key)); } catch (e2) {}
  }
}

async function _kvAll(store){
  try {
    const db = await _idbOpen();
    return await new Promise((res, rej) => {
      const tx = db.transaction(store, "readonly");
      const rq = tx.objectStore(store).getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  } catch (e) {
    AUTH.degraded = "localStorage";
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("bbpp.vault." + store + ".")) {
          try { out.push(JSON.parse(localStorage.getItem(k))); } catch (e2) {}
        }
      }
    } catch (e3) {}
    return out;
  }
}

/* ---------- 密钥派生 ----------
   一次 PBKDF2 派生 64 字节，切成两段：
     前 32 字节 → AES-GCM 密钥（加密档案）
     后 32 字节 → 再 SHA-256 得到"校验值"（存库，用来判断密码对不对）
   校验值不能反推密码，也不能当密钥用，两者用途隔离。 */
async function _deriveKeys(password, saltB64){
  const salt = _unb64(saltB64);
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: AUTH.kdfIter, hash: "SHA-256" }, base, 512);

  const encRaw = bits.slice(0, 32);
  const verRaw = bits.slice(32);

  const encKey = await crypto.subtle.importKey(
    "raw", encRaw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const verifier = _b64(await crypto.subtle.digest("SHA-256", verRaw));

  return { encKey, verifier };
}

/* ---------- 账号 ---------- */
async function authListAccounts(){
  const all = await _kvAll(AUTH.storeAcc);
  return all.map(a => ({
             username: a.username,
             createdAt: a.createdAt,
             lastLogin: a.lastLogin,
             role: a.role || "member",
             disabled: !!a.disabled,
             loginCount: a.loginCount || 0,
             failCount: a.failCount || 0,
             // 存储占用：密文字节数（含 base64 膨胀，只作量级参考）
             bytes: (a.bytes || 0)
           }))
           .sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));   // 早建的在前，便于找"第一位管理员"
}

/* 本机是否已有管理员；没有就把最早创建的账号提升为管理员。
   为什么这么设计：老版本（v1.3 之前）的账号没有 role 字段，
   不迁移的话所有人都是 member，账号管理面板永远打不开。 */
async function authEnsureAdmin(){
  const all = await _kvAll(AUTH.storeAcc);
  if (!all.length) return { created: false };
  if (all.some(a => a.role === "admin")) return { created: false };

  const first = all.slice().sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0))[0];
  first.role = "admin";
  await _kvPut(AUTH.storeAcc, first.username, first);
  await authAudit("role.migrate", first.username, "旧账号升级为本机管理员");
  return { created: true, username: first.username };
}

async function authRegister(username, password, opts){
  username = (username || "").trim();
  if (!crypto || !crypto.subtle)
    return { ok: false, error: "当前环境不支持 Web Crypto，无法加密存储" };
  if (username.length < 2) return { ok: false, error: "账号至少 2 个字符" };
  if (username.length > 24) return { ok: false, error: "账号最多 24 个字符" };
  if (/[:/\\]/.test(username)) return { ok: false, error: "账号不能包含 : / \\ 等符号" };
  if (!password || password.length < 6) return { ok: false, error: "密码至少 6 位" };

  const exists = await _kvGet(AUTH.storeAcc, username);
  if (exists) return { ok: false, error: "这个账号已经存在了" };

  const salt = _b64(crypto.getRandomValues(new Uint8Array(16)));
  const t0 = performance.now();
  const { verifier } = await _deriveKeys(password, salt);
  const cost = Math.round(performance.now() - t0);

  // 本机第一个账号自动是管理员；之后新建的一律是普通成员（除非管理员显式指定）
  const all = await _kvAll(AUTH.storeAcc);
  const role = (opts && opts.role) || (all.length === 0 ? "admin" : "member");

  const acc = {
    username, salt, verifier, role,
    disabled: false,
    createdAt: Date.now(), lastLogin: Date.now(),
    loginCount: 0, failCount: 0,
    kdfIter: AUTH.kdfIter
  };
  await _kvPut(AUTH.storeAcc, username, acc);
  await authAudit("account.create", username, `角色：${ROLE_TEXT[role]}`);

  return { ok: true, cost, salt, role };
}

async function authLogin(username, password){
  username = (username || "").trim();
  if (!crypto || !crypto.subtle)
    return { ok: false, error: "当前环境不支持 Web Crypto，无法解密数据" };

  const acc = await _kvGet(AUTH.storeAcc, username);
  if (!acc) {
    await authAudit("login.fail", username, "账号不存在");
    return { ok: false, error: "账号不存在" };
  }
  if (acc.disabled) {
    await authAudit("login.blocked", username, "账号已被管理员停用");
    return { ok: false, error: "这个账号已被管理员停用" };
  }

  const t0 = performance.now();
  const { encKey, verifier } = await _deriveKeys(password, acc.salt);
  const cost = Math.round(performance.now() - t0);

  if (verifier !== acc.verifier) {
    acc.failCount = (acc.failCount || 0) + 1;
    await _kvPut(AUTH.storeAcc, username, acc);
    await authAudit("login.fail", username, `密码错误（累计 ${acc.failCount} 次）`);
    return { ok: false, error: "密码不正确" };
  }

  AUTH.user = username;
  AUTH.role = acc.role || "member";
  AUTH.encKey = encKey;
  AUTH.ready = true;
  acc.lastLogin = Date.now();
  acc.loginCount = (acc.loginCount || 0) + 1;
  acc.bytes = await vaultUsage();
  await _kvPut(AUTH.storeAcc, username, acc);
  await authAudit("login.ok", username, `${ROLE_TEXT[AUTH.role]}登录`);
  try { localStorage.setItem("bbpp.lastuser", username); } catch (e) {}

  return { ok: true, cost, role: AUTH.role };
}

function authIsAdmin(){ return AUTH.ready && AUTH.role === "admin"; }

function authLogout(){
  if (AUTH.user) authAudit("logout", AUTH.user, "主动退出");
  AUTH.user = null;
  AUTH.role = null;
  AUTH.encKey = null;
  AUTH.ready = false;
  if (typeof _poolLocked === "function") _poolLocked();
  const g = document.getElementById("authGate");
  if (g) g.remove();
  // 账号管理浮层也要一起关掉，否则会盖在登录页上面
  const a = document.getElementById("acctGate");
  if (a) a.remove();
  // 退出后要重新拉一次账号列表，否则登录页的「本机已有」是空的
  authListAccounts().then(list => {
    window.__authAccounts = list;
    showAuthGate("login");
  }).catch(() => showAuthGate("login"));
}

/* ============================================================
   账号管理（管理员能力）
   ------------------------------------------------------------
   权限边界必须说清楚，否则就是假装有权限：
     · 管理员能做的：看账号清单 / 新建 / 停用 / 授权 / 删除
     · 管理员**做不到**的：看别人的档案内容。密钥由各自密码派生，
       没有对方密码就算有 AUTH.role==="admin" 也解不开密文。
     · 所以这里没有「查看某人的数据」按钮 —— 不是没做，是做不了。
   ============================================================ */

async function _kvKeys(store){
  try {
    const db = await _idbOpen();
    return await new Promise((res, rej) => {
      const tx = db.transaction(store, "readonly");
      const rq = tx.objectStore(store).getAllKeys();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  } catch (e) {
    const out = [];
    try {
      const pre = "bbpp.vault." + store + ".";
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(pre)) out.push(k.slice(pre.length));
      }
    } catch (e2) {}
    return out;
  }
}

/* 审计只追加、不修改；最多留 200 条，超了从最早的删 */
async function authAudit(action, target, note){
  const row = { ts: Date.now(), action, target: target || "", note: note || "", by: AUTH.user || "-" };
  try {
    await _kvPut(AUTH.storeAudit, null, row);
    const all = await _kvAll(AUTH.storeAudit);
    if (all.length > 200) {
      const drop = all.sort((a, b) => a.ts - b.ts).slice(0, all.length - 200);
      for (const d of drop) await _kvDel(AUTH.storeAudit, d.id);
    }
  } catch (e) {}
  return row;
}

async function authAuditList(limit){
  const all = await _kvAll(AUTH.storeAudit);
  return all.sort((a, b) => b.ts - a.ts).slice(0, limit || 20);
}

async function authSetRole(username, role){
  if (!authIsAdmin()) return { ok: false, error: "只有管理员能改角色" };
  if (!["admin", "member"].includes(role)) return { ok: false, error: "角色无效" };
  const acc = await _kvGet(AUTH.storeAcc, username);
  if (!acc) return { ok: false, error: "账号不存在" };

  // 不能把最后一个管理员降级，否则本机再没有人能管理账号
  if (acc.role === "admin" && role === "member") {
    const all = await _kvAll(AUTH.storeAcc);
    const admins = all.filter(a => a.role === "admin" && !a.disabled);
    if (admins.length <= 1) return { ok: false, error: "这是本机唯一的管理员，不能降级" };
  }

  acc.role = role;
  await _kvPut(AUTH.storeAcc, username, acc);
  await authAudit("role.set", username, `→ ${ROLE_TEXT[role]}`);
  if (username === AUTH.user) AUTH.role = role;
  return { ok: true };
}

async function authSetDisabled(username, disabled){
  if (!authIsAdmin()) return { ok: false, error: "只有管理员能停用账号" };
  if (username === AUTH.user) return { ok: false, error: "不能停用自己的账号" };
  const acc = await _kvGet(AUTH.storeAcc, username);
  if (!acc) return { ok: false, error: "账号不存在" };

  if (disabled && acc.role === "admin") {
    const all = await _kvAll(AUTH.storeAcc);
    const admins = all.filter(a => a.role === "admin" && !a.disabled);
    if (admins.length <= 1) return { ok: false, error: "这是本机唯一可用的管理员，不能停用" };
  }

  acc.disabled = !!disabled;
  await _kvPut(AUTH.storeAcc, username, acc);
  await authAudit(disabled ? "account.disable" : "account.enable", username, "");
  return { ok: true };
}

/* 删除账号 = 删除密文，不可恢复（没有密钥备份，谁也救不回来） */
async function authDeleteAccount(username){
  if (!authIsAdmin()) return { ok: false, error: "只有管理员能删除账号" };
  if (username === AUTH.user) return { ok: false, error: "不能删除当前登录的账号" };

  const acc = await _kvGet(AUTH.storeAcc, username);
  if (!acc) return { ok: false, error: "账号不存在" };
  if (acc.role === "admin") {
    const all = await _kvAll(AUTH.storeAcc);
    if (all.filter(a => a.role === "admin").length <= 1)
      return { ok: false, error: "这是本机唯一的管理员，不能删除" };
  }

  // 先删数据（含前缀匹配），再删账号
  const keys = await _kvKeys(AUTH.storeData);
  let removed = 0;
  for (const k of keys) {
    if (String(k).startsWith(username + ":")) { await _kvDel(AUTH.storeData, k); removed++; }
  }
  await _kvDel(AUTH.storeAcc, username);
  await authAudit("account.delete", username, `同时清除 ${removed} 份加密数据`);
  return { ok: true, removed };
}

/* 改密码：不重建账号，而是把所有密文用新密钥重新加密一遍。
   必须先全部解密成功再写盘 —— 中途失败会毁掉数据，所以分两段做。 */
async function authChangePassword(oldPwd, newPwd){
  if (!AUTH.ready) return { ok: false, error: "尚未登录" };
  if (!newPwd || newPwd.length < 6) return { ok: false, error: "新密码至少 6 位" };
  if (oldPwd === newPwd) return { ok: false, error: "新密码和原密码相同" };

  const acc = await _kvGet(AUTH.storeAcc, AUTH.user);
  if (!acc) return { ok: false, error: "账号不存在" };

  const { encKey: oldKey, verifier: oldVer } = await _deriveKeys(oldPwd, acc.salt);
  if (oldVer !== acc.verifier) return { ok: false, error: "原密码不正确" };

  // ① 全部解出来（任一失败就中止，不碰盘）
  const keys = (await _kvKeys(AUTH.storeData)).filter(k => String(k).startsWith(AUTH.user + ":"));
  const plain = [];
  for (const k of keys) {
    const rec = await _kvGet(AUTH.storeData, k);
    if (!rec || !rec.ct) continue;
    try {
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(rec.iv) }, oldKey, _unb64(rec.ct));
      plain.push([k, new TextDecoder().decode(pt)]);
    } catch (e) {
      return { ok: false, error: "有数据无法解密，改密已中止（原数据未改动）" };
    }
  }

  // ② 换盐换密钥，重新加密写回
  const salt = _b64(crypto.getRandomValues(new Uint8Array(16)));
  const { encKey: newKey, verifier: newVer } = await _deriveKeys(newPwd, salt);
  for (const [k, txt] of plain) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, newKey, new TextEncoder().encode(txt));
    await _kvPut(AUTH.storeData, k, { iv: Array.from(iv), ct: _b64(ct) });
  }

  acc.salt = salt; acc.verifier = newVer; acc.kdfIter = AUTH.kdfIter;
  await _kvPut(AUTH.storeAcc, AUTH.user, acc);
  AUTH.encKey = newKey;
  await authAudit("password.change", AUTH.user, `重加密 ${plain.length} 份数据`);

  return { ok: true, reencrypted: plain.length };
}

/* 当前账号的自述信息（给"我的账号"页签用） */
async function authSelfInfo(){
  if (!AUTH.ready) return null;
  const acc = await _kvGet(AUTH.storeAcc, AUTH.user);
  if (!acc) return null;
  const keys = (await _kvKeys(AUTH.storeData)).filter(k => String(k).startsWith(AUTH.user + ":"));
  return {
    username: AUTH.user,
    role: acc.role || "member",
    createdAt: acc.createdAt,
    lastLogin: acc.lastLogin,
    loginCount: acc.loginCount || 0,
    bytes: await vaultUsage(),
    dataFiles: keys.length,
    degraded: AUTH.degraded
  };
}

/* ---------- 加密读写 ---------- */
async function vaultWrite(name, obj){
  if (!AUTH.ready || !AUTH.encKey) return false;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, AUTH.encKey, plain);
  await _kvPut(AUTH.storeData, AUTH.user + ":" + name, { iv: Array.from(iv), ct: _b64(ct) });
  return true;
}

async function vaultRead(name){
  if (!AUTH.ready || !AUTH.encKey) return null;
  const rec = await _kvGet(AUTH.storeData, AUTH.user + ":" + name);
  if (!rec) return null;
  try {
    const ct = _unb64(rec.ct);
    const iv = new Uint8Array(rec.iv);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, AUTH.encKey, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) {
    // 解不开说明密钥不对或数据被改过，明说而不是静默返回空
    console.warn("[vault] 解密失败:", e && e.message);
    return null;
  }
}

async function vaultHas(name){
  if (!AUTH.ready) return false;
  const rec = await _kvGet(AUTH.storeData, AUTH.user + ":" + name);
  return !!rec;
}

/* 当前账号的存储占用（密文字节数），用于界面上给个量级 */
async function vaultUsage(){
  if (!AUTH.ready) return 0;
  const rec = await _kvGet(AUTH.storeData, AUTH.user + ":pool");
  if (!rec) return 0;
  return Math.round(rec.ct.length * 0.75);
}

/* ---------- 旧数据迁移 ----------
   老版本把档案池明文存在 localStorage["bbpp.pool.v2"]。
   第一个注册的账号会自动接手这份数据，之后清掉明文。 */
const LEGACY_POOL_KEY = "bbpp.pool.v2";
const MIGRATED_FLAG = "bbpp.migrated.v1";

async function authMigrateLegacy(){
  try {
    if (localStorage.getItem(MIGRATED_FLAG)) return { migrated: false, reason: "already" };
    const raw = localStorage.getItem(LEGACY_POOL_KEY);
    if (!raw) { localStorage.setItem(MIGRATED_FLAG, "1"); return { migrated: false, reason: "empty" }; }

    const o = JSON.parse(raw) || {};
    const payload = {
      added: Array.isArray(o.added) ? o.added : [],
      removed: Array.isArray(o.removed) ? o.removed : []
    };
    if (!payload.added.length && !payload.removed.length) {
      localStorage.setItem(MIGRATED_FLAG, "1");
      return { migrated: false, reason: "nothing" };
    }

    await vaultWrite("pool", payload);
    localStorage.removeItem(LEGACY_POOL_KEY);      // 明文不留在盘上
    localStorage.setItem(MIGRATED_FLAG, "1");
    return { migrated: true, added: payload.added.length, removed: payload.removed.length };
  } catch (e) {
    return { migrated: false, reason: "error:" + (e && e.message) };
  }
}

/* ============================================================
   登录界面
   ============================================================ */

let _authMode = "login";

function showAuthGate(mode, prefill){
  _authMode = mode || "login";
  let gate = document.getElementById("authGate");
  if (!gate) {
    gate = document.createElement("div");
    gate.className = "authgate";
    gate.id = "authGate";
    document.body.appendChild(gate);
  }

  const isReg = _authMode === "register";
  gate.innerHTML = `
    <div class="authcard">
      <div class="authbrand">
        <div class="authmark">
          <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M12 11v8"/><path d="M8 19h8"/>
            <path d="M5 8a7 7 0 0 0 0 8"/><path d="M19 8a7 7 0 0 1 0 8"/>
          </svg>
        </div>
        <div>
          <h1>脑力画像</h1>
          <p>效能干预智能体 · 档案在本地加密存放</p>
        </div>
      </div>

      <div class="authtabs">
        <button class="authtab ${isReg ? "" : "on"}" data-m="login">登录</button>
        <button class="authtab ${isReg ? "on" : ""}" data-m="register">新建账号</button>
      </div>

      <div class="authform">
        ${(!isReg && (window.__authAccounts || []).length) ? `
        <div class="authpicks">
          <span class="authpicklb">本机已有</span>
          ${window.__authAccounts.map(a =>
            `<button class="authpick ${a.username === (prefill || "") ? "on" : ""}" data-u="${a.username}">${a.username}</button>`
          ).join("")}
        </div>` : ""}
        <label class="authrow">
          <span>账号</span>
          <input id="authUser" type="text" autocomplete="username"
                 placeholder="请输入用户名" value="${prefill || ""}">
        </label>
        <label class="authrow">
          <span>密码</span>
          <input id="authPwd" type="password" autocomplete="${isReg ? "new-password" : "current-password"}"
                 placeholder="${isReg ? "至少 6 位" : "输入密码"}">
        </label>
        <label class="authrow ${isReg ? "" : "hide"}" id="authPwd2Wrap">
          <span>确认</span>
          <input id="authPwd2" type="password" autocomplete="new-password" placeholder="再输一次">
        </label>

        <div class="autherr" id="authErr"></div>

        <button class="authgo" id="authGo">${isReg ? "创建并登录" : "登录"}</button>
      </div>

      <p class="authnote">
        密码用于<b>派生解密密钥</b>，本机只保存盐值与校验值，<b>不保存密码本身</b>。<br>
        因此忘记密码后数据无法恢复——这是加密的代价，不是漏洞。
      </p>
    </div>`;

  gate.querySelectorAll(".authtab").forEach(b => {
    b.onclick = () => showAuthGate(b.dataset.m, (document.getElementById("authUser") || {}).value || "");
  });

  gate.querySelectorAll(".authpick").forEach(b => {
    b.onclick = () => {
      const u = document.getElementById("authUser");
      u.value = b.dataset.u;
      gate.querySelectorAll(".authpick").forEach(x => x.classList.toggle("on", x === b));
      document.getElementById("authPwd").focus();
    };
  });

  const go = document.getElementById("authGo");
  const err = document.getElementById("authErr");
  const uEl = document.getElementById("authUser");
  const pEl = document.getElementById("authPwd");
  const p2El = document.getElementById("authPwd2");

  const submit = async () => {
    const u = (uEl.value || "").trim();
    const p = pEl.value || "";
    err.textContent = "";
    go.disabled = true;
    const oldTxt = go.textContent;
    go.textContent = "处理中…";

    try {
      if (_authMode === "register") {
        if (p !== (p2El.value || "")) { err.textContent = "两次输入的密码不一致"; return; }
        const r = await authRegister(u, p);
        if (!r.ok) { err.textContent = r.error; return; }
        const l = await authLogin(u, p);
        if (!l.ok) { err.textContent = l.error; return; }
        const mig = await authMigrateLegacy();
        await unlockVaultAndBoot(mig);
      } else {
        const l = await authLogin(u, p);
        if (!l.ok) { err.textContent = l.error; return; }
        await unlockVaultAndBoot({ migrated: false });
      }
    } catch (e) {
      err.textContent = "出错了：" + ((e && e.message) || e);
    } finally {
      go.disabled = false;
      go.textContent = oldTxt;
    }
  };

  go.onclick = submit;
  gate.onkeydown = e => { if (e.key === "Enter") submit(); };
  setTimeout(() => { (uEl.value ? pEl : uEl).focus(); }, 60);
}

/* 解锁数据 → 关掉遮罩 → 启动主程序 */
async function unlockVaultAndBoot(mig){
  const pool = await vaultRead("pool");
  if (typeof _poolHydrate === "function") {
    _poolHydrate(pool || { added: [], removed: [] });
  }
  const gate = document.getElementById("authGate");
  if (gate) gate.remove();

  if (typeof renderUserBadge === "function") renderUserBadge();

  if (mig && mig.migrated) {
    // 迁移提示放在首屏，用系统消息而不是 alert
    setTimeout(() => {
      if (typeof addMsg === "function") {
        addMsg("bot", `<div class="proactive info"><div class="pav">迁移</div><div class="pbody">
          <div class="ptitle">已把本机原有的档案搬进这个账号</div>
          <div class="ptext">导入 ${mig.added} 份、删除记录 ${mig.removed} 条，并以加密形式重新落盘。
          原来的明文存档已经清除。</div>
        </div></div>`);
      }
    }, 800);
  }

  if (typeof boot === "function") boot();
}

/* ---------- 顶栏上的账号标识 ---------- */
function renderUserBadge(){
  const bar = document.querySelector(".topbar");
  if (!bar) return;
  let box = document.getElementById("userBox");
  if (!box) {
    box = document.createElement("div");
    box.className = "userbox";
    box.id = "userBox";
    bar.appendChild(box);
  }
  if (!AUTH.ready) { box.innerHTML = ""; return; }

  const u = (AUTH.user || "").replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  const isAdm = AUTH.role === "admin";
  box.innerHTML = `<button class="uname" id="uOpen" title="账号管理">
      <span class="urole ${isAdm ? "adm" : ""}">${isAdm ? "管理员" : "成员"}</span>${u}
    </button>
    <button class="ulogout" id="uLogout" title="退出登录">退出</button>`;
  const o = document.getElementById("uOpen");
  if (o) o.onclick = () => { if (typeof showAccountConsole === "function") showAccountConsole(); };
  const b = document.getElementById("uLogout");
  if (b) b.onclick = () => {
    if (confirm("退出后要重新输入密码才能打开档案。确定退出？")) authLogout();
  };
}

/* 启动入口：有账号先登录，没有就引导注册 */
async function startApp(){
  if (typeof crypto === "undefined" || !crypto.subtle) {
    // 没有 Web Crypto 就不该假装能加密，直接说明并退到无账号模式
    document.body.insertAdjacentHTML("afterbegin",
      `<div class="authgate"><div class="authcard">
        <div class="authbrand"><div class="authmark">!</div><div>
          <h1>当前浏览器不支持加密</h1>
          <p>需要 Web Crypto（Chrome / Edge 均可）</p></div></div>
        <p class="authnote">换用 Chrome 或 Edge 打开即可。若通过 file:// 打开且仍受限，请改用 启动.bat。</p>
      </div></div>`);
    return;
  }

  let accounts = [];
  try { accounts = await authListAccounts(); } catch (e) {}

  // 老数据迁移：v1.3 之前的账号没有角色字段，把最早的一个提升为管理员，
  // 否则"账号管理"入口永远不可用。
  if (accounts.length) {
    try {
      const m = await authEnsureAdmin();
      if (m.created) { accounts = await authListAccounts(); window.__adminMigrated = m.username; }
    } catch (e) {}
  }

  let last = "";
  try { last = localStorage.getItem("bbpp.lastuser") || ""; } catch (e) {}

  window.__authAccounts = accounts;

  if (!accounts.length) {
    showAuthGate("register");
  } else {
    showAuthGate("login", accounts.some(a => a.username === last) ? last : accounts[0].username);
  }

  // 测试钩子：仅在 URL 带 __test=1 时挂出，正常访问不存在
  if (location.search.indexOf("__test=1") >= 0) {
    window.__authTest = {
      register: authRegister,
      login: authLogin,
      logout: authLogout,
      boot: unlockVaultAndBoot,
      accounts: authListAccounts,
      me: authSelfInfo,
      isAdmin: authIsAdmin,
      setRole: authSetRole,
      setDisabled: authSetDisabled,
      del: authDeleteAccount,
      chpwd: authChangePassword,
      audit: authAuditList,
      ensureAdmin: authEnsureAdmin
    };
  }
}
