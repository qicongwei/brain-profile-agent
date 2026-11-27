/* ============================================================
   文件上传解析（离线 · 零依赖）
   ------------------------------------------------------------
   支持：.csv / .tsv / .txt / .json / .xlsx
   不支持：旧版 .xls（Excel 97-2003 的 OLE2 二进制），浏览器无法解析，
           会遇到该格式时给出「另存为 .xlsx / .csv」的明确指引。

   .xlsx 本质是 zip，用浏览器原生的 DecompressionStream('deflate-raw')
   解压 + 解析 sheet XML，因此无需引入任何第三方库，保持单文件离线。
   ============================================================ */

/* ---------- 文本解码（UTF-8 失败时回退 GBK） ---------- */
function decodeText(buf){
  let s = new TextDecoder("utf-8").decode(buf);
  if(s.indexOf("\uFFFD") >= 0){
    try{ s = new TextDecoder("gbk").decode(buf); }catch(e){}
  }
  return s;
}

/* ---------- ZIP 读取 ---------- */
async function inflateRaw(bytes){
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(bytes){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const lo = Math.max(0, bytes.length - 65558);
  for(let i = bytes.length - 22; i >= lo; i--){
    if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error("不是有效的 zip / xlsx 文件");

  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const out = {};
  for(let i = 0; i < count; i++){
    if(off + 46 > bytes.length || dv.getUint32(off, true) !== 0x02014b50) break;
    const method  = dv.getUint16(off + 10, true);
    const compSize= dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen= dv.getUint16(off + 30, true);
    const cmtLen  = dv.getUint16(off + 32, true);
    const lho     = dv.getUint32(off + 42, true);
    const name = new TextDecoder("utf-8").decode(bytes.subarray(off + 46, off + 46 + nameLen));
    const lnameLen  = dv.getUint16(lho + 26, true);
    const lextraLen = dv.getUint16(lho + 28, true);
    const dataStart = lho + 30 + lnameLen + lextraLen;
    let data = bytes.subarray(dataStart, dataStart + compSize);
    if(method === 8) data = await inflateRaw(data);
    out[name] = data;
    off += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

/* ---------- xlsx -> 二维网格 ---------- */
function colToIndex(ref){
  const m = ref.match(/^([A-Z]+)/);
  if(!m) return 0;
  let n = 0;
  for(const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function readXlsxGrid(bytes){
  const files = await unzip(bytes);
  const te = new TextDecoder("utf-8");

  let shared = [];
  if(files["xl/sharedStrings.xml"]){
    const xml = te.decode(files["xl/sharedStrings.xml"]);
    shared = [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m =>
      [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(""));
  }

  const sheetKey = Object.keys(files)
    .filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort()[0];
  if(!sheetKey) throw new Error("xlsx 中未找到工作表");

  const xml = te.decode(files[sheetKey]);
  const grid = [];
  for(const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)){
    const row = [];
    for(const cm of rm[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
      const attrs = cm[1], inner = cm[2] || "";
      const rref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1] || "";
      const t = (attrs.match(/t="([^"]+)"/) || [])[1] || "";
      let val = "";
      if(t === "s"){
        const vi = (inner.match(/<v>(\d+)<\/v>/) || [])[1];
        val = vi !== undefined ? (shared[+vi] || "") : "";
      } else if(t === "inlineStr"){
        val = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join("");
      } else {
        const vi = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        val = vi !== undefined ? vi : "";
      }
      row[colToIndex(rref)] = val;
    }
    grid.push(row);
  }
  return grid;
}

/* ---------- 二维网格 -> 若干条指标 ---------- */
function gridToMetrics(grid){
  if(!grid || !grid.length) return { ok:false, error:"文件里没有可读数据" };

  const allAliases = [];
  Object.values(FIELD_ALIASES).forEach(a => a.forEach(x => allAliases.push(x.toLowerCase())));

  // 定位表头行（前 10 行内，命中 ≥2 个已知字段）
  let hi = -1;
  for(let i = 0; i < Math.min(grid.length, 10); i++){
    const cells = (grid[i] || []).map(c => String(c || "").trim().toLowerCase());
    const hit = cells.filter(c => c && allAliases.indexOf(c) >= 0).length;
    if(hit >= 2){ hi = i; break; }
  }
  if(hi < 0){
    return { ok:false, error:"没找到指标表头。表头需包含「疲劳度 / 专注潜能 / 压力指数」等字段名。" };
  }

  const heads = (grid[hi] || []).map(c => String(c || "").trim());
  const rows = [];
  for(let r = hi + 1; r < grid.length; r++){
    const row = grid[r] || [];
    const obj = {};
    heads.forEach((h, c) => { if(h && row[c] !== undefined && String(row[c]).trim() !== "") obj[h] = row[c]; });
    if(!Object.keys(obj).length) continue;
    const nm = normalizeMetrics(obj);
    if(nm.lack.length >= 3) continue;      // 三个关键维度全缺 → 跳过该行
    rows.push(nm);
  }
  if(!rows.length) return { ok:false, error:"表头找到了，但没有可用的数据行。" };
  return { ok:true, headerRow: hi, rows };
}

/* ---------- 入口：解析一个文件 ---------- */
async function parseDataFile(file){
  const name = (file.name || "").toLowerCase();
  const ext = (name.match(/\.([a-z0-9]+)$/) || [])[1] || "";
  const buf = new Uint8Array(await file.arrayBuffer());

  // 旧版 .xls（OLE2 复合文档魔数 D0 CF 11 E0）
  if(buf.length >= 4 && buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0){
    return { ok:false, kind:"xls-legacy",
      error:"这是旧版 .xls（Excel 97-2003 二进制格式），浏览器无法直接读取。" };
  }

  try{
    if(ext === "xlsx" || (buf[0] === 0x50 && buf[1] === 0x4B)){
      const grid = await readXlsxGrid(buf);
      return Object.assign({ kind:"xlsx" }, gridToMetrics(grid));
    }
    if(ext === "json"){
      const obj = JSON.parse(decodeText(buf));
      const arr = Array.isArray(obj) ? obj : (obj.档案 || obj.records || [obj]);
      const rows = [];
      arr.forEach(o => {
        const m = o.厂商指标 || o.原生指标 || o.metrics || o;
        if(m && typeof m === "object"){
          const nm = normalizeMetrics(m);
          if(nm.lack.length < 3) rows.push(nm);
        }
      });
      return rows.length
        ? { ok:true, kind:"json", rows }
        : { ok:false, kind:"json", error:"JSON 里没找到指标字段（需要有 疲劳度 / 专注潜能 / 压力指数 等）。" };
    }
    // csv / tsv / txt
    const txt = decodeText(buf);
    const sep = ext === "tsv" ? "\t"
              : (txt.indexOf("\t") >= 0 && txt.indexOf(",") < 0 ? "\t" : ",");
    const grid = txt.split(/\r?\n/).filter(l => l.trim())
      .map(l => l.split(sep).map(s => s.trim().replace(/^"|"$/g, "")));
    return Object.assign({ kind: ext || "text" }, gridToMetrics(grid));
  }catch(e){
    return { ok:false, kind:ext, error:"解析失败：" + e.message };
  }
}

/* ---------- 批量上传：解析 -> 生成档案 -> 入池 ---------- */
async function handleUpload(fileList, feedEl){
  const files = Array.from(fileList || []);
  if(!files.length) return;

  const lines = [];
  let addedTotal = 0;
  const newRecs = [];

  for(const f of files){
    const p = await parseDataFile(f);
    if(!p.ok){
      if(p.kind === "xls-legacy"){
        lines.push(`<div class="upitem bad">✗ <b>${f.name}</b> — ${p.error}<br>
          <span class="uphint">请在 Excel / WPS 里「另存为」→ 选 <code>.xlsx</code> 或 <code>.csv</code> 后重新上传。</span></div>`);
      } else {
        lines.push(`<div class="upitem bad">✗ <b>${f.name}</b> — ${p.error}</div>`);
      }
      continue;
    }
    const recs = p.rows.map(r => makeProvisionalRecord(r.metrics));
    assignUserIds(recs);
    recs.forEach((rec, i) => { rec._note = `来自文件 ${f.name}` + (p.rows[i].lack.length ? `（缺：${p.rows[i].lack.join("/")}）` : ""); });
    newRecs.push(...recs);
    addedTotal += recs.length;
    lines.push(`<div class="upitem ok">✓ <b>${f.name}</b>（${p.kind}）→ 解析出 <b>${recs.length}</b> 条档案
      ${p.headerRow >= 0 ? `<span class="uphint">表头在第 ${p.headerRow + 1} 行</span>` : ""}</div>`);
  }

  if(newRecs.length){
    addRecords(newRecs);
    // 自动切到最后一条新档案
    const last = newRecs[newRecs.length - 1];
    if(typeof selectRecord === "function") selectRecord(last.档案编号);
  }

  if(feedEl){
    feedEl.className = "upfeed show";
    feedEl.innerHTML = lines.join("") +
      (addedTotal ? `<div class="upsum">共新增 <b>${addedTotal}</b> 条档案，已写入本地档案池（刷新后仍在）。</div>` : "");
  }
  return addedTotal;
}

/* 给一批档案分配不冲突的 USER-xxx 编号 */
function assignUserIds(recs){
  const used = new Set(allRecords().map(r => r.档案编号));
  let n = 1;
  recs.forEach(rec => {
    while(used.has("USER-" + String(n).padStart(3, "0"))) n++;
    const id = "USER-" + String(n).padStart(3, "0");
    rec.档案编号 = id;
    used.add(id);
    n++;
  });
}
