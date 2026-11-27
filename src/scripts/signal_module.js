/* ==========================================================================
   F1 · 信号解剖台
   目的：把离线 Python 做的信号处理搬到浏览器，现场从原始电压算出频段占比，
        并与 Python 参考值并排比对，证明「指标不是抄报告的」。
   口径与 scripts/extract_eeg.py 完全一致：
        线性去趋势（最小二乘） → 汉宁窗 → DFT 正频率 → 四频段功率归一化
   ========================================================================== */

const SIG_FS = 170.6;
const SIG_BANDS = [["Delta", 0.5, 4], ["Theta", 4, 8], ["Alpha", 8, 13], ["Beta", 13, 30]];

/* 内置样本：SUBJ-01 第 1 段 · Fp1-A1 · 1535 点（原始十六进制，未做任何预处理） */
const SIG_SAMPLE = {
  文件: "SUBJ-01脑电原始数据.xls",
  段: 1, 通道: "Fp1-A1", 样本数: 1535,
  hex: "854,7AF,7C5,884,851,798,7F3,849,831,8B6,928,8A4,8AD,98C,98B,8E8,8EA,8F0,87C,8A0,91D,88E,843,87B,8FA,942,961,934,7EF,7FB,864,7BB,748,7DE,7BA,71F,7E0,8B0,8AC,8D7,922,8C9,85A,893,8A8,83C,88A,8DC,824,81C,8A9,83A,818,8F1,8A5,83F,89B,87E,761,753,844,94E,990,97F,8F3,80F,838,868,7C7,82D,8F9,947,915,8FC,82C,746,7F9,89F,840,8B5,918,893,895,88C,81D,7BA,7D6,7FC,7AF,80C,84E,7BF,7C4,872,882,81A,856,870,7C8,807,848,7EA,821,8A4,83E,80F,8F8,9A4,970,98A,9C9,989,9AA,A13,954,8AD,8F3,93A,8A1,8C1,91F,8B2,880,8EE,8F3,8B3,8C6,91B,8DF,952,978,840,7FC,8B6,92F,931,92A,8EC,820,870,909,8C7,886,896,873,8AA,8CB,8E5,8DB,8C9,8D7,860,8A6,923,8E4,861,8AF,89A,7E1,7BB,812,818,84E,8C6,8A4,875,8AD,8D0,8ED,924,92C,8D9,8A4,8F5,870,7BF,84F,927,93F,8F0,8AD,866,861,88A,888,826,822,84D,7E2,7EB,81C,7A0,79C,84A,8E1,915,93D,8CB,840,852,866,8BE,8EE,8DD,879,804,845,8C8,8A6,8A2,880,7B4,795,833,856,80F,838,814,777,78D,7E1,7C3,7F0,885,812,744,77E,7D8,78B,7C5,7E0,766,78B,82C,876,851,883,8E1,8A1,8E6,925,836,7F7,842,7B9,73B,7E6,896,832,8C4,968,9DE,99C,929,87B,819,88C,8B4,848,892,8AA,806,851,8C1,8C5,887,847,85A,809,80A,86B,8A5,8AD,8B9,825,7A5,82A,86D,7EA,879,90C,8AD,87A,8A5,8B9,887,89A,8AE,821,884,927,91B,8FC,90F,8C3,812,76B,70F,68B,6DF,74A,744,734,755,6E0,6A4,73C,6EB,677,6D6,725,6D2,73C,7FE,832,851,83E,7BF,745,7BA,82E,764,756,7C4,777,740,7CA,7B9,715,741,76A,6F1,729,79E,722,6B5,77D,758,67A,6EE,74D,699,6D7,75B,667,5DA,6B9,70E,6A4,767,826,818,857,8AD,80F,812,927,98C,92D,993,99D,882,8B0,938,885,862,92B,971,9A6,A32,A78,A10,A0C,A88,A89,A09,9B4,99F,964,9B7,9C9,91E,923,9C7,9FC,99B,991,961,8B3,8F7,940,8B1,888,91E,91A,889,8D2,909,8B6,8D2,905,85C,81F,84A,7EF,80D,8D1,91E,8D4,918,94B,8D5,8B3,8CB,8FC,92E,97D,9B0,950,986,96D,8B5,868,8E3,8D9,892,8DD,8A0,809,842,82B,7E0,86F,8D5,82F,7B1,7E4,86F,8B5,96A,A01,A12,A06,9CC,938,8F3,94D,93C,90D,920,901,89B,933,928,7C6,789,847,8DF,8EE,97E,945,833,861,849,752,749,827,8EF,921,976,95C,854,821,84D,797,777,7E6,7B7,784,847,88C,7EF,82F,8DF,9B6,9CF,97F,8E5,85B,8A8,88A,7E2,862,903,8EF,8BE,8CE,8B8,898,924,8C5,7AA,80B,8AA,8AC,8BE,859,7DD,7C4,852,7C6,6E6,719,790,752,7E0,855,7D8,783,82F,8C8,880,8E4,93C,8C5,8DE,925,7FC,786,827,8FF,8F2,95C,9E7,9A9,98E,9D2,8F6,825,881,874,7BB,81C,8E4,86B,85B,8E0,89A,87B,919,8B4,7B0,7F0,862,7F9,872,94D,8A9,7E9,825,832,7F1,87B,87E,794,7FD,8B8,8AC,917,959,915,865,8BE,908,86D,891,8EB,81A,781,83D,863,84E,8CC,934,8FF,8CA,8FF,8DF,8B4,909,862,775,831,8A6,7C0,7D4,82E,758,6EE,7C0,821,7E7,8A3,914,853,87E,92D,925,8B0,93B,985,954,98D,97C,8E7,93D,9AB,93A,895,88E,889,8C3,8A3,6C0,5EA,6FF,81A,815,815,8BB,8C8,87A,8B6,80B,738,7F2,8EF,92B,8CD,8F2,88E,80D,872,8B1,80D,80E,871,776,78B,8B2,8E1,819,808,7F5,763,7FD,8DF,8DE,90F,98B,8F8,85B,8CC,8ED,859,8A7,8C9,7F3,7F0,88B,788,6DC,7A0,87A,912,935,8E3,820,7E0,878,87D,828,89C,850,769,7AF,7CB,752,79A,86C,851,7FE,875,803,713,7F8,8B5,820,880,938,9BC,9A6,A01,9CE,882,84A,7BF,6D5,76F,8C6,875,7E2,87C,89D,842,8DB,904,881,8D9,97B,943,913,999,9C3,98F,988,93C,825,80B,8A7,888,84A,924,958,8F3,8E0,8AB,80F,805,834,816,865,8E7,8DD,8A3,918,925,916,943,901,7C4,7A3,807,6EC,663,71B,7AF,7AE,864,8DD,895,8AE,94D,983,962,9D0,976,897,859,859,7CA,7C9,85B,8CD,908,91B,8FD,851,86D,8C5,83F,80C,89B,89E,844,87D,851,782,80D,85D,774,783,843,802,79A,83E,7D3,71C,7E5,845,7B1,76A,72B,65E,64B,79C,887,888,94D,9BE,90F,8ED,8E3,912,917,939,91E,816,7CA,784,691,6B2,771,7CA,7E0,913,99F,957,96D,9B0,9BB,9A5,930,857,85E,92D,967,89E,897,8E6,82D,852,8EB,82A,7B5,89C,911,81C,7CD,82F,851,848,8A3,8FC,929,8EF,89A,829,888,89F,7E0,800,89D,8AE,859,870,8AF,8B0,8C2,8BB,800,78D,7BD,758,7B2,8B8,937,944,983,991,94A,918,913,8E8,861,82C,811,809,835,879,82E,85B,8E5,918,92B,910,87C,7B1,82F,8A9,833,82A,89C,886,840,879,8AD,830,84C,87C,809,7EB,851,874,841,854,870,841,8A3,924,97E,9C2,A02,985,8FA,94D,975,95F,92C,8FB,82E,80F,8A3,891,862,8FC,8D6,819,89B,908,88B,866,8AA,85B,83C,862,84F,80A,864,882,7FD,828,889,7F4,7DD,870,827,79D,827,85F,780,7B3,844,834,853,8E0,91B,8E4,931,90A,840,851,8B3,875,86C,8D0,92A,90C,8CD,88D,863,843,863,7F3,7D6,854,891,861,889,8D1,8EF,925,8CB,794,75D,80F,844,7F6,82C,83A,789,7B2,85A,82D,83D,8F6,8BC,82A,88A,94A,9A5,91B,8AB,85A,839,84F,7F6,74F,7E3,81A,721,746,779,791,7E5,83B,7EF,788,836,897,800,831,8CB,8F2,8FC,91F,914,8D6,8C4,8DA,882,86B,889,837,818,839,812,7FF,881,8C3,832,859,8DD,8D7,8EB,95F,952,8F9,8AB,8BA,8B5,893,889,8ED,8F5,8A6,7BB,6F1,75C,820,7D5,81B,8D7,876,821,858,7DC,755,7E9,864,819,838,8BC,86D,81A,871,848,811,8B4,908,885,83D,860,81B,80C,872,80F,7AC,817,88D,8A4,907,96E,916,8CC,8D2,860,7B2,7F2,81F,7C3,866,90F,8AF,879,8BD,855,812,8D4,93B,845,84D,8B4,831,83F,8DF,96F,971,909,8B0,82F,8A0,901,8B0,8A3,8F3,91C,929,965,92B,865,82A,85A,7EF,800,89F,862,835,8B8,8C6,857,80B,80A,769,761,7FA,7DE,79C,7E0,7D5,7B0,7C7,7B2,752,7C5,87C,842,806,81C,879,8A7,89D,85E,768,7AA,8A2,8AE,82A,88E,8A6,832,841,879,804,812,867,7D0,7CB,871,8D9,908,916,922,86F,847,897,8E5,901,95D,971,904,927,948,8C4,89C,8F4,90C,8FC,912,92A,983,9FF,98C,8A0,8C5,92B,8F1,887,8B0,899,843,86D,83E,76A,7AB,875,886,88A,8F4,93D,8F8,8F1,8E4,830,82C,89D,8A4,862,83B,7E8,7A3,81F,86A,803,801,872,8B1,8C8,8CA,878,7E2,7FA,84B,81D,857,868,7AF,755,7BC,77E,74B,802,863,88D,8C7,8B8,846,81E,881,875,827,8BC,937,900,8CA,8EC,903,929,950,95C,92C,924,925,8CD,8A9,8AC,87E,86F,8C3,8B3,835,868,874,7E0,7DD,835,808,7F5,836,828,7EC,85A,8C2,856,8B7,94B,903,8AA,88D,83C,7CE,863,8D0,8BE,8D3,920,97E,972,92A,963,98D,9A0,9B4,97D,92C,918,8F2,901,8CC,7A5,6E9,71E,7A2,7C1,7D3,832,872,883,8C5,8DD,8B8,8B2,877,817,7D8,7F0,81B,813,806,7E5,7A6,7C1,7CF,772,7B3,829,833,81A,825,820,7FE,814,831,7EC,7FA,83F,846,83B,87F,8AF,898,897,856,7A3,7C1,82A,7DE,7C2,7CF,798,7F7,852,81E,7B0,847,8F5,916,941,938,893,7E8,7C6,7BA,7B8,7FC,7F8,76F,78B,7FC,833,838,833,864,89B,8CB,8D0,850,8B3,93A,8F7,89B,8B6,8A4,848,872,8CC,89E,86C,892,862,844,85B,800,7D5,7F0,7FA,7EF,840,88D,822,84A,8DD,902,8C0,8B1,8B3,84D,853,885,82A,83A,89E,881,866,879,84A,7E1,831,8B0,8FB,8D6,8D1,90C,8ED,8B7,851,7A7,7DC,82B,7C8,7D3,833,7D0,751,7C8,83D,890,8BB,8F8,8BA,87A,8AC,8BB,896,8B9,890,83A,84E,882,840,820,865,8B2,8A7,89E,86D,820,827,87E,843,802,82D,8B8,8F8,900,907,912,8E0,8B6,892,867,861,878,841,84A,801,727,79E,818,7D2,805,8B1,874,83F,8A4,911,92F,91C,8EF,896,863,87C,886,879,8F9,8FB,84E,837,881,8B4,8A4,887,83A,7E7,7F6"
};

/* Python 侧同口径参考值（extract_eeg.py 的 band_power） */
const SIG_REF = { Delta: 23.3025, Theta: 30.0589, Alpha: 20.0581, Beta: 26.5804 };

/* ---------- 解析：十六进制串 → 采样点 ---------- */
function hexToSamples(text){
  const clean = String(text || "").replace(/0X/gi, "").trim();
  if(!clean) return [];
  return clean.split(/[^0-9A-Fa-f]+/).filter(Boolean)
    .map(s => parseInt(s, 16)).filter(v => !isNaN(v));
}

/* ---------- 线性去趋势（与 numpy.linalg.lstsq 同解） ---------- */
function detrendLinear(x){
  const n = x.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for(let i = 0; i < n; i++){ sx += i; sy += x[i]; sxx += i * i; sxy += i * x[i]; }
  const den = n * sxx - sx * sx;
  if(!den) return x.slice();
  const k = (n * sxy - sx * sy) / den;
  const b = (sy - k * sx) / n;
  const out = new Float64Array(n);
  for(let i = 0; i < n; i++) out[i] = x[i] - (k * i + b);
  return out;
}

/* ---------- 汉宁窗（与 np.hanning 同口径：N-1 分母） ---------- */
function hanningWin(n){
  const w = new Float64Array(n);
  for(let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/* ---------- 直接 DFT，只算正频率 0..N/2 ---------- */
function dftPower(y, n){
  const half = Math.floor(n / 2);
  const power = new Float64Array(half + 1);
  for(let k = 0; k <= half; k++){
    let re = 0, im = 0;
    const w = (-2 * Math.PI * k) / n;
    for(let i = 0; i < n; i++){
      const ang = w * i;
      re += y[i] * Math.cos(ang);
      im += y[i] * Math.sin(ang);
    }
    power[k] = re * re + im * im;
  }
  return power;
}

/* ---------- 按频段汇总为相对功率（%） ---------- */
function bandPercent(power, n, fs){
  const sums = {}, total = { v: 0 };
  SIG_BANDS.forEach(([name]) => { sums[name] = 0; });
  const half = power.length - 1;
  for(let k = 0; k <= half; k++){
    const f = (k * fs) / n;
    for(const [name, lo, hi] of SIG_BANDS){
      if(f >= lo && f < hi){ sums[name] += power[k]; total.v += power[k]; break; }
    }
  }
  const out = {};
  for(const [name] of SIG_BANDS) out[name] = total.v > 0 ? (sums[name] / total.v) * 100 : 0;
  return out;
}

/* ---------- 主入口：一段 Hex → 完整解剖结果 ---------- */
function analyzeSignal(text){
  const raw = hexToSamples(text);
  if(raw.length < 256){
    return { ok: false, error: `识别到 ${raw.length} 个采样点，至少需要 256 个。请粘贴原始脑电的十六进制序列（逗号分隔）。` };
  }
  const t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();

  const n = raw.length;
  const detrended = detrendLinear(raw);
  const win = hanningWin(n);
  const y = new Float64Array(n);
  for(let i = 0; i < n; i++) y[i] = detrended[i] * win[i];

  const power = dftPower(y, n);
  const bands = bandPercent(power, n, SIG_FS);

  const dt = ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0;

  // 主导频段（神经特质推断，与 import_module.js 的 inferTrait 同逻辑）
  const trio = { Alpha: bands.Alpha, Theta: bands.Theta, Beta: bands.Beta };
  const lead = Object.keys(trio).reduce((a, b) => trio[a] >= trio[b] ? a : b);
  const traitMap = { Beta: "Beta主导型", Alpha: "Alpha主导型", Theta: "Theta主导型" };

  return {
    ok: true,
    n, fs: SIG_FS,
    seconds: +(n / SIG_FS).toFixed(2),
    bands,
    slow: +(bands.Delta + bands.Theta).toFixed(2),
    lead,
    trait: traitMap[lead],
    ms: Math.round(dt),
    rawMean: +(raw.reduce((a, b) => a + b, 0) / n).toFixed(1),
    wave: detrended,
    power, half: Math.floor(n / 2)
  };
}

/* ---------- 波形缩略图（降采样到约 260 段） ---------- */
function sigWaveSvg(wave, w, h){
  const n = wave.length;
  let lo = Infinity, hi = -Infinity;
  for(let i = 0; i < n; i++){ if(wave[i] < lo) lo = wave[i]; if(wave[i] > hi) hi = wave[i]; }
  const span = (hi - lo) || 1;
  const step = Math.max(1, Math.floor(n / 260));
  const pts = [];
  for(let i = 0; i < n; i += step){
    const x = (i / (n - 1)) * w;
    const yv = h - ((wave[i] - lo) / span) * (h - 4) - 2;
    pts.push(x.toFixed(1) + "," + yv.toFixed(1));
  }
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="sigsvg">
    <line x1="0" y1="${(h / 2).toFixed(1)}" x2="${w}" y2="${(h / 2).toFixed(1)}" stroke="#D3D1C7" stroke-width="0.5" stroke-dasharray="3 3"/>
    <polyline points="${pts.join(" ")}" fill="none" stroke="#185FA5" stroke-width="1.2"/>
  </svg>`;
}

/* ---------- 频谱曲线（0–30Hz，平方根压缩纵轴） ---------- */
function sigSpectrumSvg(power, n, w, h){
  const kMax = Math.min(power.length - 1, Math.floor((30 / SIG_FS) * n));
  const vals = [];
  for(let k = 1; k <= kMax; k++) vals.push([k, Math.sqrt(power[k])]);
  const vmax = vals.reduce((m, v) => Math.max(m, v[1]), 1);
  const step = Math.max(1, Math.floor(vals.length / 200));
  const pts = [];
  for(let i = 0; i < vals.length; i += step){
    const [k, v] = vals[i];
    const x = ((k * SIG_FS / n) / 30) * w;
    const yv = h - (v / vmax) * (h - 4) - 2;
    pts.push(x.toFixed(1) + "," + yv.toFixed(1));
  }
  const grid = [4, 8, 13].map(f => {
    const x = ((f / 30) * w).toFixed(1);
    return `<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="#CECBF6" stroke-width="0.5"/>
      <text x="${(+x + 2)}" y="9" font-size="9" fill="#7F77DD">${f}Hz</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="sigsvg">
    ${grid}
    <polyline points="${pts.join(" ")}" fill="none" stroke="#534AB7" stroke-width="1.2"/>
  </svg>`;
}

/* ---------- 视图 ---------- */
function renderSigView(){
  const box = $("sigBody");
  if(!box) return;
  box.innerHTML = `
    <div class="sighead">
      <div class="siglead">把一段原始脑电电压粘进来，浏览器现场算出频段占比。</div>
      <div class="sigbtns">
        <button class="xbtn ghost" onclick="loadSigSample()">载入内置样本</button>
        <button class="xbtn" onclick="runSignal()">开始重算</button>
      </div>
    </div>
    <textarea id="sigInput" class="siginput" spellcheck="false"
      placeholder="粘贴十六进制采样序列，逗号分隔。例如：854,7AF,7C5,884,…"></textarea>
    <div class="sigmeta">单通道单段约 9 秒（1535 点 @ 170.6Hz）。粘贴多段时会逐段计算，最多 4 段。</div>
    <div id="sigOut" class="sigout"></div>`;
}

function loadSigSample(){
  const el = $("sigInput");
  if(el){ el.value = SIG_SAMPLE.hex; }
  runSignal();
}

function runSignal(){
  const out = $("sigOut");
  const inp = $("sigInput");
  if(!out || !inp) return;
  const text = inp.value.trim();
  if(!text){
    out.innerHTML = `<div class="sigerr">先粘贴一段十六进制序列，或点「载入内置样本」。</div>`;
    return;
  }

  // 按换行分段，最多 4 段
  const chunks = text.split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 4);
  out.innerHTML = `<div class="sigrun">正在计算 ${chunks.length} 段…（直接 DFT，单段约 0.1 秒）</div>`;

  setTimeout(() => {
    const results = chunks.map(c => analyzeSignal(c));
    const bad = results.filter(r => !r.ok);
    if(bad.length === results.length){
      out.innerHTML = `<div class="sigerr">${bad[0].error}</div>`;
      return;
    }

    const isSample = chunks.length === 1 && Math.abs((results[0].n || 0) - SIG_SAMPLE.样本数) === 0
                     && results[0].rawMean === 2162.5;

    const cards = results.map((r, idx) => {
      if(!r.ok) return `<div class="sigerr">第 ${idx + 1} 段：${r.error}</div>`;
      const rows = SIG_BANDS.map(([name]) => {
        const v = r.bands[name];
        return `<div class="band">
          <span class="nm" style="width:42px">${name}</span>
          <span class="track"><i class="${name === r.lead ? "bg-purple" : "bg-teal"}" style="width:${Math.min(100, v).toFixed(1)}%"></i></span>
          <span class="num">${v.toFixed(2)}%</span>
        </div>`;
      }).join("");

      let compare = "";
      if(isSample && idx === 0){
        const diffs = SIG_BANDS.map(([name]) => Math.abs(r.bands[name] - SIG_REF[name]));
        const maxDiff = Math.max(...diffs);
        compare = `
          <div class="sigcmp">
            <div class="scrow"><span class="sck">Python · numpy rfft</span><span class="scv">${SIG_BANDS.map(([n2]) => SIG_REF[n2].toFixed(4)).join(" / ")}</span></div>
            <div class="scrow"><span class="sck">浏览器 · 纯 JS DFT</span><span class="scv">${SIG_BANDS.map(([n2]) => r.bands[n2].toFixed(4)).join(" / ")}</span></div>
            <div class="scrow ok"><span class="sck">最大偏差</span><span class="scv">${maxDiff.toFixed(6)} 个百分点</span></div>
            <div class="scnote">两套独立实现（Python 离线 / 浏览器在线）对同一段原始电压算出同一组数。指标不是抄厂商报告的，是从电压推出来的。</div>
          </div>`;
      } else {
        compare = `<div class="sigcmp"><div class="scnote">自定义输入：无 Python 参考值可比对。上方数值为本浏览器实算结果。</div></div>`;
      }

      return `
        <div class="sigcard">
          <div class="sigcardhead">
            <span class="sigtag">第 ${idx + 1} 段</span>
            <span class="siginfo">${r.n} 采样点 · ${r.fs}Hz · 约 ${r.seconds} 秒 · 直流均值 ${r.rawMean} · 计算耗时 ${r.ms}ms</span>
          </div>
          <div class="sigsec">① 去趋势后的原始波形</div>
          ${sigWaveSvg(r.wave, 640, 64)}
          <div class="sigsec">② 频谱（0–30Hz，纵轴平方根压缩）</div>
          ${sigSpectrumSvg(r.power, r.n, 640, 72)}
          <div class="sigsec">③ 四频段相对功率</div>
          ${rows}
          <div class="sigfoot">
            <span>慢波（Delta+Theta）<b>${r.slow.toFixed(2)}%</b></span>
            <span>主导频段 <b>${r.lead}</b></span>
            <span>推断特质 <b>${r.trait}</b></span>
          </div>
          ${compare}
        </div>`;
    }).join("");

    out.innerHTML = cards;
  }, 20);
}
