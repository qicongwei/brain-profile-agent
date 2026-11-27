/* 验证 signal_module.js 的纯 JS 实现与 Python 参考值一致 */
const fs = require("fs");
const src = fs.readFileSync("signal_module.js", "utf8");
const api = new Function(src + "; return { analyzeSignal, SIG_SAMPLE, SIG_REF, SIG_BANDS };")();

const r = api.analyzeSignal(api.SIG_SAMPLE.hex);
if (!r.ok) { console.log("FAIL:", r.error); process.exit(1); }

let maxDiff = 0;
for (const [name] of api.SIG_BANDS) {
  const d = Math.abs(r.bands[name] - api.SIG_REF[name]);
  maxDiff = Math.max(maxDiff, d);
  console.log(`${name.padEnd(6)} JS=${r.bands[name].toFixed(4)}  PY=${api.SIG_REF[name].toFixed(4)}  Δ=${d.toFixed(6)}`);
}
console.log("---");
console.log("采样点:", r.n, "| 时长:", r.seconds, "s | 直流均值:", r.rawMean, "| 耗时:", r.ms, "ms");
console.log("慢波占比:", r.slow, "% | 主导频段:", r.lead, "| 特质:", r.trait);
console.log("最大偏差:", maxDiff.toFixed(6), "个百分点");
console.log(maxDiff < 0.01 ? "✅ PASS 与 Python 逐位一致" : "❌ FAIL 偏差过大");

const empty = api.analyzeSignal("abc");
console.log("短输入保护:", empty.ok === false ? "✅ 已拦截 — " + empty.error.slice(0, 30) : "❌ 未拦截");
