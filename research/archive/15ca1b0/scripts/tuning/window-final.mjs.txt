// 窗口方案的最终严格验证。
// 剔除 betaVolScaleCap（已证明是纯杠杆）后，只保留窗口 [2,3]（10:30 + 11:00），
// 用五重检验：逐组合×逐年不劣、季度不劣、预热长度、邻域扰动、成交时点分布。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../../market/adapters/backtest-input.mjs';
import { runBacktest } from '../../application/backtest-service.mjs';
import { marketDirectory } from '../../storage/paths.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const CANDIDATE = { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } };
const cand = variant(CANDIDATE);

const YEARS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025' },
  y2026: { from: '2026-01-05', to: '2026-12-09', label: '2026' },
  both: { from: '2025-01-02', to: '2026-12-09', label: '两年合并' },
};
const QUARTERS = [
  ['2025 Q1', '2025-01-02', '2025-03-31'], ['2025 Q2', '2025-04-01', '2025-06-30'],
  ['2025 Q3', '2025-07-01', '2025-09-30'], ['2025 Q4', '2025-10-01', '2025-12-31'],
  ['2026 Q1', '2026-01-05', '2026-03-31'], ['2026 Q2', '2026-04-01', '2026-06-30'],
  ['2026 Q3', '2026-07-01', '2026-09-30'], ['2026 Q4', '2026-10-01', '2026-12-09'],
];

function agg(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    const r = evaluate(strategy, symbol, profileId, window);
    rows.push({ symbol, profileId, net: r.net, returnPct: r.returnPct, maxDDPct: r.maxDDPct, trades: r.trades, fees: r.fees, closedCycles: r.closedCycles, profitableCycles: r.profitableCycles, maxDeployedPct: r.maxDeployedPct });
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    meanDDPct: rows.reduce((s, r) => s + r.maxDDPct, 0) / rows.length,
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
    fees: rows.reduce((s, r) => s + r.fees, 0),
  };
}

const out = { candidate: CANDIDATE, checks: {} };

console.log('=== 一、年度汇总 ===');
for (const [k, w] of Object.entries(YEARS)) {
  const b = agg(baseStrategy, w), c = agg(cand, w);
  out.checks[k] = { base: { net: b.net, worstDDPct: b.worstDDPct }, cand: { net: c.net, worstDDPct: c.worstDDPct } };
  console.log(`  ${w.label.padEnd(8)} 基线 ${b.net.toFixed(0).padStart(7)} (${(b.returnPct >= 0 ? '+' : '') + b.returnPct.toFixed(2)}%, 回撤 ${b.worstDDPct.toFixed(2)}%)` +
    `  →  候选 ${c.net.toFixed(0).padStart(7)} (${(c.returnPct >= 0 ? '+' : '') + c.returnPct.toFixed(2)}%, 回撤 ${c.worstDDPct.toFixed(2)}%)` +
    `  | 增量 ${(c.net - b.net >= 0 ? '+' : '') + (c.net - b.net).toFixed(0)}  成交 ${b.trades}→${c.trades}  费用 ${b.fees.toFixed(0)}→${c.fees.toFixed(0)}`);
}
console.log();

console.log('=== 二、逐组合 × 逐年不劣检验 ===');
let worse = 0, total = 0, ddWorse = 0;
for (const [k, w] of Object.entries(YEARS)) {
  const b = agg(baseStrategy, w), c = agg(cand, w);
  for (let i = 0; i < 4; i++) {
    total++;
    const d = c.rows[i].net - b.rows[i].net;
    const dd = c.rows[i].maxDDPct - b.rows[i].maxDDPct;
    if (d < -1e-6) worse++;
    if (dd > 1e-6) ddWorse++;
    console.log(`  ${w.label.padEnd(8)} ${c.rows[i].symbol} p${c.rows[i].profileId}: ${b.rows[i].net.toFixed(0).padStart(6)} → ${c.rows[i].net.toFixed(0).padStart(6)} ` +
      `(${(d >= 0 ? '+' : '') + d.toFixed(0).padStart(6)}) ${d >= -1e-6 ? 'ok' : '变差'} | ` +
      `回撤 ${b.rows[i].maxDDPct.toFixed(2)}% → ${c.rows[i].maxDDPct.toFixed(2)}% (${(dd >= 0 ? '+' : '') + dd.toFixed(2)}) ${dd > 1e-6 ? '恶化' : 'ok'}`);
  }
}
console.log(`  收益变差 ${worse}/${total} 单元，回撤恶化 ${ddWorse}/${total} 单元`);
out.checks.cellWorse = worse; out.checks.cellTotal = total; out.checks.cellDdWorse = ddWorse;
console.log();

console.log('=== 三、季度不劣检验（8 个季度）===');
let qWorse = 0;
for (const [label, from, to] of QUARTERS) {
  const w = { from, to };
  const b = agg(baseStrategy, w), c = agg(cand, w);
  const ok = c.net >= b.net - 1e-6;
  if (!ok) qWorse++;
  console.log(`  ${label}  基线 ${b.net.toFixed(0).padStart(7)} (${(b.returnPct >= 0 ? '+' : '') + b.returnPct.toFixed(2)}%, 回撤 ${b.worstDDPct.toFixed(2)}%)` +
    `  →  候选 ${c.net.toFixed(0).padStart(7)} (${(c.returnPct >= 0 ? '+' : '') + c.returnPct.toFixed(2)}%, 回撤 ${c.worstDDPct.toFixed(2)}%)  ${ok ? 'ok' : '变差'}`);
}
console.log(`  季度变差 ${qWorse}/8`);
out.checks.quarterWorse = qWorse;
console.log();

console.log('=== 四、预热长度敏感性 ===');
const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const inputCache = new Map();
function inputFor(symbol, warmup) {
  const key = symbol + '@' + warmup;
  if (!inputCache.has(key)) {
    const m = repository.get(symbol);
    inputCache.set(key, toBacktestInput({ ...m, days: m.days.filter(d => d.date >= warmup), actions: m.actions.filter(a => a.date >= warmup) }));
  }
  return inputCache.get(key);
}
for (const warmup of ['2025-11-03', '2024-11-04']) {
  const w = { from: '2026-01-05', to: '2026-12-09' };
  let bNet = 0, cNet = 0;
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    bNet += runBacktest(inputFor(symbol, warmup), { strategy: baseStrategy, profileId, from: w.from, to: w.to }).summary.liquidationNet;
    cNet += runBacktest(inputFor(symbol, warmup), { strategy: cand, profileId, from: w.from, to: w.to }).summary.liquidationNet;
  }
  console.log(`  预热自 ${warmup}  基线 ${bNet.toFixed(0)}  候选 ${cNet.toFixed(0)}  增量 ${(cNet - bNet >= 0 ? '+' : '') + (cNet - bNet).toFixed(0)}`);
}
console.log();

console.log('=== 五、邻域扰动稳健性（单窗口增减）===');
const NEIGHBORS = [
  ['[2,3] 候选', { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } }],
  ['[2,3,4] 加13:00', { rules: { betaSlots: [0, 1, 2] }, execution: { delay: 2 } }],
  ['[2,3,5] 加13:30', { rules: { betaSlots: [0, 1, 3] }, execution: { delay: 2 } }],
  ['[2,3,6] 加14:00', { rules: { betaSlots: [0, 1, 4] }, execution: { delay: 2 } }],
  ['[2,3,7] 加14:30', { rules: { betaSlots: [0, 1, 5] }, execution: { delay: 2 } }],
  ['[1,3] 10:00+11:00', { rules: { betaSlots: [0, 2] }, execution: { delay: 1 } }],
  ['[3,4] 11:00+13:00', { rules: { betaSlots: [0, 1] }, execution: { delay: 3 } }],
  ['[1,2] 10:00+10:30', { rules: { betaSlots: [0, 1] }, execution: { delay: 1 } }],
  ['[2,4] 10:30+13:00', { rules: { betaSlots: [0, 2] }, execution: { delay: 2 } }],
];
const baseBoth = agg(baseStrategy, YEARS.both);
let neighborOk = 0;
for (const [name, patch] of NEIGHBORS) {
  const s = agg(variant(patch), YEARS.both);
  const s25 = agg(variant(patch), YEARS.y2025);
  const s26 = agg(variant(patch), YEARS.y2026);
  const b25 = agg(baseStrategy, YEARS.y2025), b26 = agg(baseStrategy, YEARS.y2026);
  const beat = s.net > baseBoth.net;
  if (beat) neighborOk++;
  console.log(`  ${name.padEnd(20)} 合并 ${(s.net - baseBoth.net >= 0 ? '+' : '') + (s.net - baseBoth.net).toFixed(0).padStart(6)}  ` +
    `2025 ${(s25.net - b25.net >= 0 ? '+' : '') + (s25.net - b25.net).toFixed(0).padStart(6)}  ` +
    `2026 ${(s26.net - b26.net >= 0 ? '+' : '') + (s26.net - b26.net).toFixed(0).padStart(6)}  ` +
    `回撤 ${s.worstDDPct.toFixed(2)}%  成交 ${String(s.trades).padStart(3)}  ${beat ? '优于基线' : '劣于基线'}`);
}
console.log(`  邻域优于基线 ${neighborOk}/${NEIGHBORS.length}`);
out.checks.neighborOk = neighborOk; out.checks.neighborTotal = NEIGHBORS.length;
console.log();

console.log('=== 六、买入时点分布（解释为什么上午窗口有效）===');
for (const [name, strategy] of [['基线 [1,4]', baseStrategy], ['候选 [2,3]', cand]]) {
  const dist = {}; let n = 0; let avgFillVsLimit = 0;
  for (const symbol of SYMBOLS) {
    const input = toBacktestInput(repository.get(symbol));
    for (const profileId of PROFILES) {
      const result = runBacktest(input, { strategy, profileId, from: YEARS.both.from, to: YEARS.both.to });
      for (const t of result.trades) {
        if (t.side !== 'buy') continue;
        const time = t.stamp.slice(11, 16);
        dist[time] = (dist[time] ?? 0) + 1;
        n++;
        if (t.limit) avgFillVsLimit += t.price / t.limit - 1;
      }
    }
  }
  const parts = Object.entries(dist).sort().map(([t, c]) => `${t}:${c}(${(c / n * 100).toFixed(0)}%)`).join('  ');
  console.log(`  ${name.padEnd(12)} 买入 ${n} 笔`);
  console.log(`    ${parts}`);
  console.log(`    成交价相对限价平均 ${(avgFillVsLimit / n * 100).toFixed(3)}%（正数=优于限价）`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/window-final.json', JSON.stringify(out, null, 1));
console.log();
console.log('saved window-final.json');
