// 挂单窗口全空间搜索：能力普查显示窗口是唯一双向占优的维度。
// 8 根 30 分钟 K 线对应 8 个下单窗口序号，betaSlots 声明信号窗口，
// 实际下单窗口 = slot + execution.delay。全空间 = 255 个非空子集 × 8 种延迟。
// 同时用「2025 与 2026 都改善」作为硬门槛，避免再次只在一个年份上占优。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

function run(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const r = evaluate(strategy, symbol, profileId, window);
      rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
    }
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
  };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = run(baseStrategy, w);
console.log('基线  2025 ' + base.y2025.net.toFixed(0) + '  2026 ' + base.y2026.net.toFixed(0) +
  '  合并 ' + base.both.net.toFixed(0) + '  回撤 ' + base.both.worstDDPct.toFixed(2) + '%');
console.log();

// 全部非空子集
const subsets = [];
for (let mask = 1; mask < 256; mask++) {
  const slots = [];
  for (let bit = 0; bit < 8; bit++) if (mask & (1 << bit)) slots.push(bit);
  subsets.push(slots);
}

const all = [];
let done = 0;
const total = subsets.length * 8;
for (const slots of subsets) {
  for (let delay = 0; delay < 8; delay++) {
    // slot + delay 必须落在 0..7，否则该窗口永远不会下单
    const effective = slots.map(s => s + delay).filter(s => s < 8);
    if (!effective.length) { done++; continue; }
    try {
      const strategy = variant({ rules: { betaSlots: slots }, execution: { delay } });
      const r = { slots, delay, effective };
      for (const [k, w] of Object.entries(WINDOWS)) r[k] = run(strategy, w);
      r.d25 = r.y2025.net - base.y2025.net;
      r.d26 = r.y2026.net - base.y2026.net;
      r.dBoth = r.both.net - base.both.net;
      r.bothBetter = r.d25 > 0 && r.d26 > 0;
      r.ddBetter = r.both.worstDDPct <= base.both.worstDDPct + 1e-6;
      all.push(r);
    } catch { /* 无效组合 */ }
    done++;
    if (done % 400 === 0) process.stdout.write('  ' + done + '/' + total + '\n');
  }
}

console.log();
console.log('有效组合 ' + all.length);
const better = all.filter(r => r.dBoth > 0);
const bothBetter = all.filter(r => r.bothBetter);
const strict = all.filter(r => r.bothBetter && r.ddBetter);
console.log('合并优于基线 ' + better.length + ' | 两年双向占优 ' + bothBetter.length +
  ' | 双向且回撤不恶化 ' + strict.length);
console.log();

const show = r => `slots [${r.slots}] delay ${r.delay} → 实际窗口 [${r.effective}]`;
const line = r => `  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
  `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
  `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  最差组合 ${r.both.minNet.toFixed(0)}`;

console.log('=== 双向占优 + 回撤不恶化，按合并增量排序（前 25）===');
strict.sort((a, b) => b.dBoth - a.dBoth);
for (const r of strict.slice(0, 25)) {
  console.log(show(r));
  console.log(line(r));
}
console.log();

console.log('=== 双向占优中回撤恶化的（供参考，前 8）===');
const ddWorse = bothBetter.filter(r => !r.ddBetter).sort((a, b) => b.dBoth - a.dBoth);
for (const r of ddWorse.slice(0, 8)) {
  console.log(show(r));
  console.log(line(r));
}
console.log();

// 逐组合明细：最优解 vs 基线
if (strict.length) {
  const top = strict[0];
  console.log('=== 最优解逐组合明细（两年合并）===');
  const strategy = variant({ rules: { betaSlots: top.slots }, execution: { delay: top.delay } });
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const b = evaluate(baseStrategy, symbol, profileId, WINDOWS.both);
      const c = evaluate(strategy, symbol, profileId, WINDOWS.both);
      console.log(`  ${symbol} p${profileId}: ${b.net.toFixed(0)} -> ${c.net.toFixed(0)} ` +
        `(${(c.net - b.net >= 0 ? '+' : '') + (c.net - b.net).toFixed(0)}) | ` +
        `回撤 ${b.maxDDPct.toFixed(2)}% -> ${c.maxDDPct.toFixed(2)}% | 成交 ${b.trades} -> ${c.trades}`);
    }
  }
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/slots.json',
  JSON.stringify({
    base: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { net: v.net, worstDDPct: v.worstDDPct, trades: v.trades }])),
    counts: { valid: all.length, better: better.length, bothBetter: bothBetter.length, strict: strict.length },
    strict: strict.slice(0, 60).map(r => ({
      slots: r.slots, delay: r.delay, effective: r.effective,
      d25: r.d25, d26: r.d26, dBoth: r.dBoth,
      worstDDPct: r.both.worstDDPct, trades: r.both.trades, minNet: r.both.minNet,
    })),
  }, null, 1));
console.log();
console.log('saved slots.json');
