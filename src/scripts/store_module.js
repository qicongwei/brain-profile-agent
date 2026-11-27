/* ============================================================
   档案池管理 + 本地持久化（Storage Layer）
   ------------------------------------------------------------
   内置 7 份档案来自构建期注入（RECORDS），视为只读。
   用户的「添加 / 删除」不改动内置池，而是记在一个叠加层里：

       { added: [档案…], removed: ["SUBJ-01", …] }

   可见档案池 = RECORDS − removed + added

   叠加层存到哪里，由登录状态决定：
     - 已登录 → 加密后写入 vault（见 auth_module.js），明文不落盘
     - 未登录 → 不会走到这里（登录遮罩挡在 boot 之前）

   为什么还保留「同步调用、异步落盘」的写法：
     上层有十几处调用 savePool()，改成 async 会让调用方全都要 await。
     所以这里做成「先改内存 + 标脏 + 防抖 flush」，对上层保持同步签名。
   ============================================================ */

const STORE_KEY = "bbpp.pool.v2";   // 旧版明文键，仅用于一次性迁移
let _overlay = { added: [], removed: [] };

let _poolDirty = false;
let _flushTimer = null;

/* 登录成功后由 auth_module 调用：把解密出来的叠加层灌进内存 */
function _poolHydrate(o){
  const src = o || {};
  _overlay = {
    added: Array.isArray(src.added) ? src.added : [],
    removed: Array.isArray(src.removed) ? src.removed : []
  };
  _poolDirty = false;
}

/* 退出登录：清空内存，避免下一个人在同一标签页里看到上一个人的数据 */
function _poolLocked(){
  _overlay = { added: [], removed: [] };
  _poolDirty = false;
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
}

async function flushPool(){
  if (!_poolDirty) return;
  if (typeof AUTH === "undefined" || !AUTH.ready) return;
  _poolDirty = false;
  try {
    await vaultWrite("pool", _overlay);
  } catch (e) {
    _poolDirty = true;   // 写失败就留着，下次再试
  }
}

function loadPool(){
  // 数据已由 auth_module 的 unlockVaultAndBoot 灌入内存，这里不需要再读；
  // 保留函数是为了兼容旧调用点与测试。
  if (typeof AUTH !== "undefined" && AUTH.ready) return;
}

function savePool(){
  _poolDirty = true;
  if (_flushTimer) clearTimeout(_flushTimer);
  _flushTimer = setTimeout(() => { _flushTimer = null; flushPool(); }, 250);
}

/* 关键操作后立刻落盘，不等防抖（评估完成、删除档案这类）
   页面隐藏/关闭时也尽量冲一次 */
if (typeof window !== "undefined") {
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPool();
  });
  window.addEventListener("pagehide", () => { flushPool(); });
}

/* ---------- 可见档案池 ---------- */
function allRecords(){
  const removed = new Set(_overlay.removed);
  return RECORDS.filter(r => !removed.has(r.档案编号)).concat(_overlay.added);
}

function poolStats(){
  return {
    total: allRecords().length,
    builtin: RECORDS.length - _overlay.removed.length,
    added: _overlay.added.length,
    removed: _overlay.removed.length
  };
}

function isBuiltin(subj){ return RECORDS.some(r => r.档案编号 === subj); }
function isUserAdded(subj){ return _overlay.added.some(r => r.档案编号 === subj); }

/* 用户新增档案的编号：USER-001 起递增 */
function nextUserId(){
  const used = new Set(_overlay.added.map(r => r.档案编号));
  let n = 1;
  while(used.has("USER-" + String(n).padStart(3, "0"))) n++;
  return "USER-" + String(n).padStart(3, "0");
}

/* ---------- 增 / 删 / 恢复 ---------- */
function addRecords(recs){
  const list = Array.isArray(recs) ? recs : [recs];
  list.forEach(rec => {
    const i = _overlay.added.findIndex(x => x.档案编号 === rec.档案编号);
    if(i >= 0) _overlay.added[i] = rec;
    else _overlay.added.push(rec);
    // 若该编号此前被删过，恢复它
    _overlay.removed = _overlay.removed.filter(x => x !== rec.档案编号);
  });
  savePool();
  refreshPoolUI();
  return list.length;
}

function removeRecord(subj){
  const i = _overlay.added.findIndex(x => x.档案编号 === subj);
  if(i >= 0){
    _overlay.added.splice(i, 1);
  } else if(RECORDS.some(r => r.档案编号 === subj)){
    if(_overlay.removed.indexOf(subj) < 0) _overlay.removed.push(subj);
  }
  // 若删掉的正是当前生效档案，回到"未选择"，不自动换成别人的档案
  if(currentSubj && currentSubj.档案编号 === subj){
    currentSubj = null;
  }
  if(typeof tempRecord !== "undefined" && tempRecord && tempRecord.档案编号 === subj){
    tempRecord = null;
    if($("tempTag")) $("tempTag").classList.remove("show");
  }
  savePool();
  refreshPoolUI();
}

function restoreDefaults(){
  _overlay = { added: [], removed: [] };
  savePool();
  currentSubj = null;
  if(typeof tempRecord !== "undefined"){
    tempRecord = null;
    if($("tempTag")) $("tempTag").classList.remove("show");
  }
  refreshPoolUI();
}

function clearAdded(){
  _overlay.added = [];
  savePool();
  refreshPoolUI();
}

/* ---------- 统一刷新入口 ---------- */
function refreshPoolUI(){
  if(typeof initSubjects === "function") initSubjects();
  if(typeof renderPanel === "function") renderPanel();
  if(typeof renderPoolList === "function") renderPoolList();
  if(typeof renderTrendView === "function"){
    const v = $("viewTrend");
    if(v && v.classList.contains("show")) renderTrendView();
  }
}

/* 把当前生效档案切到指定编号（选择） */
function selectRecord(subj){
  const pool = allRecords();
  const found = pool.find(r => r.档案编号 === subj);
  if(!found) return false;
  currentSubj = found;
  // 明确选择内置档案时，让临时档案让位
  if(typeof tempRecord !== "undefined" && tempRecord){
    tempRecord = null;
    if($("tempTag")) $("tempTag").classList.remove("show");
  }
  if($("subjSel")) $("subjSel").value = String(pool.indexOf(found));
  renderPanel();
  return true;
}
