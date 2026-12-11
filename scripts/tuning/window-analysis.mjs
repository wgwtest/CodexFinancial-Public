// 窗口归一化分析：搜索空间里不同 betaSlots + delay 会映射到同一个「实际下单窗口」，
// 结果完全相同。这里按实际窗口归一化去重，找出真正起作用的是哪几个窗口，
// 并做逐组合严格检验（每个证券×情景在 2025 与 2026 都不得变差、回撤不得恶化）。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const BAR_LABELS = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

/** 实际下单窗口 = 声明 slot + delay，落在 0..7 之外等于该窗口不存在。 */
const effectiveOf = (slots, delay) => [...new Set(slots.map(s => s + delay).filter(s => s < 8))].sort((a, b) => a - b);

/** 用最简声明表达一个实际窗口：slot 取最小值，delay 取 0。 */
const minimal = effective => ({ slots: effective.map(s => s - Math.min(...effective)), delay: Math.min(...effective) });

function cells(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const r = evaluate(strategy, symbol, profileId, window);
      rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
    }
  }
  return rows;
}

function agg(rows) {
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
  };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = { rows: cells(baseStrategy, w), ...agg(cells(baseStrategy, w)) };
console.log('基线（声明 slots [0,3] delay 1 → 实际窗口 [' + effectiveOf([0, 3], 1) + '] = ' +
  effectiveOf([0, 3], 1).map(i => BAR_LABELS[i]).join(' + ') + '）');
for (const k of Object.keys(WINDOWS)) {
  console.log(`  ${k.padEnd(6)} 净额 ${base[k].net.toFixed(0).padStart(7)}  回撤 ${base[k].worstDDPct.toFixed(2)}%  成交 ${base[k].trades}  最差组合 ${base[k].minNet.toFixed(0)}`);
}
console.log();

// 枚举全部不同的实际窗口集合
const seen = new Set();
const targets = [];
for (let mask = 1; mask < 256; mask++) {
  const eff = [];
  for (let bit = 0; bit < 8; bit++) if (mask & (1 << bit)) eff.push(bit);
  const key = eff.join(',');
  if (seen.has(key)) continue;
  seen.add(key);
  targets.push(eff);
}

const results = [];
let done = 0;
for (const eff of targets) {
  const { slots, delay } = minimal(eff);
  const strategy = variant({ rules: { betaSlots: slots }, execution: { delay } });
  const r = { eff, slots, delay };
  for (const [k, w] of Object.entries(WINDOWS)) {
    r[k] = { rows: cells(strategy, w), ...agg(cells(strategy, w)) };
  }
  r.d25 = r.y2025.net - base.y2025.net;
  r.d26 = r.y2026.net - base.y2026.net;
  r.dBoth = r.both.net - base.both.net;

  // 逐组合严格检验
  let netWorse = 0, ddWorse = 0;
  for (let i = 0; i < 4; i++) {
    for (const k of ['y2025', 'y2026']) {
      if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) netWorse++;
      if (r[k].rows[i].maxDDPct > base[k].rows[i].maxDDPct + 1e-6) ddWorse++;
    }
  }
  r.netWorse = netWorse;   // 满分 8（4 组合 × 2 年）
  r.ddWorse = ddWorse;
  r.bothBetter = r.d25 > 0 && r.d26 > 0;
  r.strict = netWorse === 0 && ddWorse === 0;
  results.push(r);
  done++;
  if (done % 50 === 0) process.stdout.write('  ' + done + '/' + targets.length + '\n');
}

console.log();
console.log('不同实际窗口集合 ' + results.length + ' 个');
console.log('两年双向占优 ' + results.filter(r => r.bothBetter).length +
  ' | 逐组合严格通过（8 个单元全不劣）' + results.filter(r => r.strict).length);
console.log();

const label = eff => `[${eff}] ` + eff.map(i => BAR_LABELS[i]).join('+');
const line = r => `  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
  `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
  `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  最差组合 ${r.both.minNet.toFixed(0)}  ` +
  `变差单元 ${r.netWorse}/8  回撤恶化 ${r.ddWorse}/8`;

console.log('=== 逐组合严格通过（8 个单元全不劣 + 回撤全不恶化），按合并增量排序 ===');
const strict = results.filter(r => r.strict).sort((a, b) => b.dBoth - a.dBoth);
if (strict.length) {
  for (const r of strict.slice(0, 15)) {
    console.log(label(r.eff));
    console.log(line(r));
  }
} else {
  console.log('  （无）');
}
console.log();

console.log('=== 两年双向占优但未过严格检验（前 10）===');
const loose = results.filter(r => r.bothBetter && !r.strict).sort((a, b) => b.dBoth - a.dBoth);
for (const r of loose.slice(0, 10)) {
  console.log(label(r.eff));
  console.log(line(r));
}
console.log();

console.log('=== 单窗口贡献（只开一个窗口 vs 基线）===');
for (let i = 0; i < 8; i++) {
  const r = results.find(x => x.eff.length === 1 && x.eff[0] === i);
  if (!r) continue;
  console.log(`  ${BAR_LABELS[i]}  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
    `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
    `成交 ${String(r.both.trades).padStart(3)}  ${r.bothBetter ? '★双向' : ''}`);
}
console.log();

console.log('=== 双窗口组合（前 12，按合并增量）===');
const pairs = results.filter(r => r.eff.length === 2).sort((a, b) => b.dBoth - a.dBoth);
for (const r of pairs.slice(0, 12)) {
  console.log(`  ${label(r.eff).padEnd(34)} 合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
    `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
    `变差 ${r.netWorse}/8  回撤恶化 ${r.ddWorse}/8  ${r.strict ? '★严格' : r.bothBetter ? '双向' : ''}`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/windows.json',
  JSON.stringify({
    base: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { net: v.net, worstDDPct: v.worstDDPct, trades: v.trades }])),
    counts: { distinct: results.length, bothBetter: results.filter(r => r.bothBetter).length, strict: strict.length },
    strict: strict.slice(0, 30).map(r => ({
      eff: r.eff, slots: r.slots, delay: r.delay, d25: r.d25, d26: r.d26, dBoth: r.dBoth,
      worstDDPct: r.both.worstDDPct, trades: r.both.trades, minNet: r.both.minNet,
    })),
    loose: loose.slice(0, 20).map(r => ({
      eff: r.eff, d25: r.d25, d26: r.d26, dBoth: r.dBoth, netWorse: r.netWorse, ddWorse: r.ddWorse,
    })),
  }, null, 1));
console.log();
console.log('saved windows.json');
