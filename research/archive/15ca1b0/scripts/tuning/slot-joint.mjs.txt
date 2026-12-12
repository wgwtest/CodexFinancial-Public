// 窗口 × 挂单有效期联合搜索：窗口位置决定挂单时点，betaRestBars 决定挂单存活多久，
// 两者直接耦合。基线 restBars=4 是按旧窗口 [1,4] 调的，窗口换成 [2,3] 后需要重新确认。
// 同时纳入与窗口耦合的入场深度、波动率定仓上限等维度。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

function cells(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    const r = evaluate(strategy, symbol, profileId, window);
    rows.push({ net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
  }
  return rows;
}
function agg(rows) {
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return { net, returnPct: net / capital * 100, worstDDPct: Math.max(...rows.map(r => r.maxDDPct)), trades: rows.reduce((s, r) => s + r.trades, 0), minNet: Math.min(...rows.map(r => r.net)) };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = { rows: cells(baseStrategy, w), ...agg(cells(baseStrategy, w)) };

const SLOT_PATCH = { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } };
const BASE_SLOT = variant(SLOT_PATCH);
const slotBase = {};
for (const [k, w] of Object.entries(WINDOWS)) slotBase[k] = { rows: cells(BASE_SLOT, w), ...agg(cells(BASE_SLOT, w)) };

console.log('基线        合并 ' + base.both.net.toFixed(0) + '  回撤 ' + base.both.worstDDPct.toFixed(2) + '%');
console.log('窗口 [2,3]  合并 ' + slotBase.both.net.toFixed(0) + '  回撤 ' + slotBase.both.worstDDPct.toFixed(2) + '%');
console.log();

const SPACE = {
  'rules.betaRestBars': [0, 1, 2, 3, 4, 5, 6],
  'rules.betaDepthATR': [0.75, 0.85, 0.95, 1.05, 1.15],
  'rules.betaVolScaleCap': [1.25, 1.4, 1.6, 1.8],
  'risk.betaTrailATR': [1.35, 1.5, 1.65, 1.8],
};
const keys = Object.keys(SPACE);
const total = Object.values(SPACE).reduce((n, v) => n * v.length, 1);
console.log('搜索空间 ' + total + ' 组（窗口固定 [2,3]）');
console.log();

const all = [];
const idx = keys.map(() => 0);
let done = 0;
while (true) {
  const assignment = Object.fromEntries(keys.map((k, i) => [k, SPACE[k][idx[i]]]));
  const ov = { rules: { betaSlots: [0, 1] }, risk: {}, execution: { delay: 2 } };
  for (const [p, v] of Object.entries(assignment)) { const [g, k] = p.split('.'); ov[g][k] = v; }
  try {
    const strategy = variant(ov);
    const r = { assignment };
    for (const [k, w] of Object.entries(WINDOWS)) r[k] = { rows: cells(strategy, w), ...agg(cells(strategy, w)) };
    r.d25 = r.y2025.net - base.y2025.net;
    r.d26 = r.y2026.net - base.y2026.net;
    r.dBoth = r.both.net - base.both.net;
    // 相对「仅换窗口」的增量
    r.vsSlot = r.both.net - slotBase.both.net;
    let netWorse = 0, ddWorse = 0;
    for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
      if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) netWorse++;
      if (r[k].rows[i].maxDDPct > base[k].rows[i].maxDDPct + 1e-6) ddWorse++;
    }
    r.netWorse = netWorse; r.ddWorse = ddWorse;
    r.bothBetter = r.d25 > 0 && r.d26 > 0;
    r.strict = netWorse === 0 && ddWorse === 0;
    r.changed = Object.entries(assignment)
      .filter(([p, v]) => { const [g, k] = p.split('.'); return baseStrategy[g]?.[k] !== v; })
      .map(([p, v]) => p.split('.')[1] + '=' + v);
    all.push(r);
  } catch { /* 无效组合 */ }
  done++;
  if (done % 200 === 0) process.stdout.write('  ' + done + '/' + total + '\n');
  let i = keys.length - 1;
  while (i >= 0) { idx[i]++; if (idx[i] < SPACE[keys[i]].length) break; idx[i] = 0; i--; }
  if (i < 0) break;
}

console.log();
console.log('有效 ' + all.length + ' | 两年双向占优 ' + all.filter(r => r.bothBetter).length +
  ' | 严格通过（8 单元全不劣+回撤不恶化）' + all.filter(r => r.strict).length);
console.log();

const line = r => `  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
  `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
  `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  最差 ${r.both.minNet.toFixed(0).padStart(6)}  ` +
  `变差 ${r.netWorse}/8  回撤恶化 ${r.ddWorse}/8`;

console.log('=== 严格通过，按合并增量排序（前 15）===');
const strict = all.filter(r => r.strict).sort((a, b) => b.dBoth - a.dBoth);
if (strict.length) {
  for (const r of strict.slice(0, 15)) { console.log('  ' + (r.changed.join(' ') || '(仅窗口)')); console.log(line(r)); }
} else {
  console.log('  （无）');
}
console.log();

console.log('=== 两年双向占优，按合并增量排序（前 12）===');
const both = all.filter(r => r.bothBetter).sort((a, b) => b.dBoth - a.dBoth);
for (const r of both.slice(0, 12)) { console.log('  ' + (r.changed.join(' ') || '(仅窗口)')); console.log(line(r)); }
console.log();

console.log('=== 各维度单独贡献（窗口固定 [2,3]，其余取基线）===');
for (const key of keys) {
  const [g, k] = key.split('.');
  console.log(key);
  for (const v of SPACE[key]) {
    const patch = { rules: { betaSlots: [0, 1] }, risk: {}, execution: { delay: 2 } };
    patch[g][k] = v;
    const strategy = variant(patch);
    const a = agg(cells(strategy, WINDOWS.both));
    const a25 = agg(cells(strategy, WINDOWS.y2025));
    const a26 = agg(cells(strategy, WINDOWS.y2026));
    const baseValue = baseStrategy[g]?.[k];
    const isBase = baseValue === v;
    console.log(`  ${String(v).padEnd(6)} 合并 ${(a.net - base.both.net >= 0 ? '+' : '') + (a.net - base.both.net).toFixed(0).padStart(6)}  ` +
      `2025 ${(a25.net - base.y2025.net >= 0 ? '+' : '') + (a25.net - base.y2025.net).toFixed(0).padStart(6)}  ` +
      `2026 ${(a26.net - base.y2026.net >= 0 ? '+' : '') + (a26.net - base.y2026.net).toFixed(0).padStart(6)}  ` +
      `回撤 ${a.worstDDPct.toFixed(2)}%  成交 ${String(a.trades).padStart(3)}` +
      (isBase ? '  ← 基线值' : baseValue === undefined ? '  ← 基线未显式设置' : ''));
  }
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/slot-joint.json',
  JSON.stringify({
    base: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { net: v.net, worstDDPct: v.worstDDPct, trades: v.trades }])),
    slotOnly: Object.fromEntries(Object.entries(slotBase).map(([k, v]) => [k, { net: v.net, worstDDPct: v.worstDDPct, trades: v.trades }])),
    counts: { valid: all.length, bothBetter: both.length, strict: strict.length },
    strict: strict.slice(0, 30).map(r => ({ changed: r.changed, d25: r.d25, d26: r.d26, dBoth: r.dBoth, worstDDPct: r.both.worstDDPct, trades: r.both.trades, minNet: r.both.minNet })),
  }, null, 1));
console.log();
console.log('saved slot-joint.json');
