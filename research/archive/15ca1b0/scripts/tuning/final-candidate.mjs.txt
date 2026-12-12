// 最终候选定型验证：窗口 slots[0,1] delay 2 + betaTailCapATR 5。
// 全部检验：年度、逐组合、季度、预热、邻域、杠杆判别、成交质量。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../../market/adapters/backtest-input.mjs';
import { runBacktest } from '../../application/backtest-service.mjs';
import { marketDirectory } from '../../storage/paths.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const PATCH = { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } };
const cand = variant(PATCH);
const winOnly = variant({ rules: { betaSlots: [0, 1] }, execution: { delay: 2 } });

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
    rows.push({ symbol, profileId, net: r.net, returnPct: r.returnPct, maxDDPct: r.maxDDPct, trades: r.trades,
      fees: r.fees, closedCycles: r.closedCycles, profitableCycles: r.profitableCycles, lossCycles: r.lossCycles,
      maxDeployedPct: r.maxDeployedPct, exposedFraction: r.exposedFraction });
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  const deployed = rows.reduce((s, r) => s + r.maxDeployedPct * capitalOf(r.profileId) / 100, 0);
  return {
    rows, net, returnPct: net / capital * 100, deployed,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    meanDDPct: rows.reduce((s, r) => s + r.maxDDPct, 0) / rows.length,
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
    fees: rows.reduce((s, r) => s + r.fees, 0),
    cycles: rows.reduce((s, r) => s + r.closedCycles, 0),
    profitable: rows.reduce((s, r) => s + r.profitableCycles, 0),
  };
}

const out = { patch: PATCH };

console.log('=== 一、年度汇总（三者对比）===');
for (const [k, w] of Object.entries(YEARS)) {
  const b = agg(baseStrategy, w), w2 = agg(winOnly, w), c = agg(cand, w);
  out[k] = { base: b, winOnly: w2, cand: c };
  console.log(`  ${w.label.padEnd(8)}`);
  for (const [name, s] of [['基线', b], ['仅窗口', w2], ['窗口+尾部5', c]]) {
    console.log(`    ${name.padEnd(10)} 净额 ${s.net.toFixed(0).padStart(7)}  收益 ${(s.returnPct >= 0 ? '+' : '') + s.returnPct.toFixed(2)}%`.padEnd(44) +
      `  最差回撤 ${s.worstDDPct.toFixed(2)}%  均值 ${s.meanDDPct.toFixed(2)}%  成交 ${String(s.trades).padStart(3)}  ` +
      `周期 ${s.cycles}(盈${s.profitable})  费用 ${s.fees.toFixed(0)}  最差组合 ${s.minNet.toFixed(0)}`);
  }
}
console.log();

console.log('=== 二、逐组合 × 逐年不劣检验 ===');
let worse = 0, ddWorse = 0, total = 0;
for (const [k, w] of Object.entries(YEARS)) {
  const b = out[k].base, c = out[k].cand;
  for (let i = 0; i < 4; i++) {
    total++;
    const d = c.rows[i].net - b.rows[i].net;
    const dd = c.rows[i].maxDDPct - b.rows[i].maxDDPct;
    if (d < -1e-6) worse++;
    if (dd > 1e-6) ddWorse++;
    console.log(`  ${w.label.padEnd(8)} ${c.rows[i].symbol} p${c.rows[i].profileId}: ${b.rows[i].net.toFixed(0).padStart(6)} → ${c.rows[i].net.toFixed(0).padStart(6)} ` +
      `(${(d >= 0 ? '+' : '') + d.toFixed(0).padStart(6)}) ${d >= -1e-6 ? 'ok' : '变差'} | ` +
      `回撤 ${b.rows[i].maxDDPct.toFixed(2)}% → ${c.rows[i].maxDDPct.toFixed(2)}% (${(dd >= 0 ? '+' : '') + dd.toFixed(2)}) ${dd > 1e-6 ? '恶化' : 'ok'} | ` +
      `周期 ${b.rows[i].closedCycles}(盈${b.rows[i].profitableCycles}) → ${c.rows[i].closedCycles}(盈${c.rows[i].profitableCycles})`);
  }
}
console.log(`  收益变差 ${worse}/${total}，回撤恶化 ${ddWorse}/${total}`);
out.cellWorse = worse; out.cellDdWorse = ddWorse; out.cellTotal = total;
console.log();

console.log('=== 三、季度检验 ===');
let qWorse = 0;
for (const [label, from, to] of QUARTERS) {
  const w = { from, to };
  const b = agg(baseStrategy, w), c = agg(cand, w);
  const ok = c.net >= b.net - 1e-6;
  if (!ok) qWorse++;
  console.log(`  ${label}  基线 ${b.net.toFixed(0).padStart(7)} → 候选 ${c.net.toFixed(0).padStart(7)}  (${(c.net - b.net >= 0 ? '+' : '') + (c.net - b.net).toFixed(0).padStart(6)})  ${ok ? 'ok' : '变差'}`);
}
console.log(`  季度变差 ${qWorse}/8`);
out.quarterWorse = qWorse;
console.log();

console.log('=== 四、预热长度敏感性 ===');
const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const inputCache = new Map();
const inputFor = (symbol, warmup) => {
  const key = symbol + '@' + warmup;
  if (!inputCache.has(key)) {
    const m = repository.get(symbol);
    inputCache.set(key, toBacktestInput({ ...m, days: m.days.filter(d => d.date >= warmup), actions: m.actions.filter(a => a.date >= warmup) }));
  }
  return inputCache.get(key);
};
const warm = {};
for (const w of ['2025-11-03', '2024-11-04']) {
  const win = { from: '2026-01-05', to: '2026-12-09' };
  let bNet = 0, cNet = 0;
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    bNet += runBacktest(inputFor(symbol, w), { strategy: baseStrategy, profileId, from: win.from, to: win.to }).summary.liquidationNet;
    cNet += runBacktest(inputFor(symbol, w), { strategy: cand, profileId, from: win.from, to: win.to }).summary.liquidationNet;
  }
  warm[w] = { base: bNet, cand: cNet, delta: cNet - bNet };
  console.log(`  预热自 ${w}  基线 ${bNet.toFixed(0)}  候选 ${cNet.toFixed(0)}  增量 ${(cNet - bNet >= 0 ? '+' : '') + (cNet - bNet).toFixed(0)}`);
}
out.warmup = warm;
const warmSpread = Math.abs(warm['2025-11-03'].delta - warm['2024-11-04'].delta);
console.log(`  两种预热下增量差 ${warmSpread.toFixed(0)} 元（越小越稳健）`);
console.log();

console.log('=== 五、杠杆判别（收益是否只是仓位放大）===');
const bBoth = out.both.base, cBoth = out.both.cand;
console.log(`  基线  净额 ${bBoth.net.toFixed(0)}  最大占用 ${bBoth.deployed.toFixed(0)}  收益/占用 ${(bBoth.net / bBoth.deployed * 100).toFixed(2)}%  成交 ${bBoth.trades}  周期 ${bBoth.cycles}`);
console.log(`  候选  净额 ${cBoth.net.toFixed(0)}  最大占用 ${cBoth.deployed.toFixed(0)}  收益/占用 ${(cBoth.net / cBoth.deployed * 100).toFixed(2)}%  成交 ${cBoth.trades}  周期 ${cBoth.cycles}`);
console.log(`  收益 ×${(cBoth.net / bBoth.net).toFixed(2)}  占用 ×${(cBoth.deployed / bBoth.deployed).toFixed(2)}  成交 ×${(cBoth.trades / bBoth.trades).toFixed(2)}  周期 ×${(cBoth.cycles / bBoth.cycles).toFixed(2)}`);
console.log(`  资金效率 ${(bBoth.net / bBoth.deployed * 100).toFixed(2)}% → ${(cBoth.net / cBoth.deployed * 100).toFixed(2)}%  ` +
  `(${cBoth.net / cBoth.deployed > bBoth.net / bBoth.deployed ? '提升' : '下降'})`);
console.log(`  每周期平均收益 ${(bBoth.net / bBoth.cycles).toFixed(0)} → ${(cBoth.net / cBoth.cycles).toFixed(0)}  ` +
  `胜率 ${(bBoth.profitable / bBoth.cycles * 100).toFixed(1)}% → ${(cBoth.profitable / cBoth.cycles * 100).toFixed(1)}%`);
console.log();

console.log('=== 六、邻域扰动稳健性 ===');
const NEIGHBORS = [
  ['候选本体', PATCH],
  ['尾部上限 4', { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 4 }, execution: { delay: 2 } }],
  ['尾部上限 6', { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 6 }, execution: { delay: 2 } }],
  ['尾部上限 8', { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 8 }, execution: { delay: 2 } }],
  ['加 13:00 窗口', { rules: { betaSlots: [0, 1, 2] }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
  ['加 14:00 窗口', { rules: { betaSlots: [0, 1, 4] }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
  ['跟踪 1.8', { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 5, betaTrailATR: 1.8 }, execution: { delay: 2 } }],
  ['跟踪 1.5', { rules: { betaSlots: [0, 1] }, risk: { betaTailCapATR: 5, betaTrailATR: 1.5 }, execution: { delay: 2 } }],
  ['深度 0.85', { rules: { betaSlots: [0, 1], betaDepthATR: 0.85 }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
  ['深度 1.05', { rules: { betaSlots: [0, 1], betaDepthATR: 1.05 }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
  ['restBars 3', { rules: { betaSlots: [0, 1], betaRestBars: 3 }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
  ['restBars 5', { rules: { betaSlots: [0, 1], betaRestBars: 5 }, risk: { betaTailCapATR: 5 }, execution: { delay: 2 } }],
];
let nbOk = 0;
for (const [name, patch] of NEIGHBORS) {
  const s = agg(variant(patch), YEARS.both);
  const s25 = agg(variant(patch), YEARS.y2025);
  const s26 = agg(variant(patch), YEARS.y2026);
  const beat = s.net > bBoth.net;
  if (beat) nbOk++;
  console.log(`  ${name.padEnd(16)} 合并 ${(s.net - bBoth.net >= 0 ? '+' : '') + (s.net - bBoth.net).toFixed(0).padStart(6)}  ` +
    `2025 ${(s25.net - out.y2025.base.net >= 0 ? '+' : '') + (s25.net - out.y2025.base.net).toFixed(0).padStart(6)}  ` +
    `2026 ${(s26.net - out.y2026.base.net >= 0 ? '+' : '') + (s26.net - out.y2026.base.net).toFixed(0).padStart(6)}  ` +
    `回撤 ${s.worstDDPct.toFixed(2)}%  ${beat ? '优于基线' : '劣于基线'}`);
}
console.log(`  邻域优于基线 ${nbOk}/${NEIGHBORS.length}`);
out.neighborOk = nbOk; out.neighborTotal = NEIGHBORS.length;
console.log();

console.log('=== 七、成交质量 ===');
for (const [name, strategy] of [['基线', baseStrategy], ['候选', cand]]) {
  let buys = 0, planned = 0, give = 0, gap = 0;
  for (const symbol of SYMBOLS) {
    const input = toBacktestInput(repository.get(symbol));
    for (const profileId of PROFILES) {
      const result = runBacktest(input, { strategy, profileId, from: YEARS.both.from, to: YEARS.both.to });
      planned += result.orders.filter(o => o.side === 'buy').length;
      for (const t of result.trades) {
        if (t.side !== 'buy') continue;
        buys++;
        if (t.limit) give += t.limit - t.price;
        if (t.signalAt) {
          const BAR = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
          const barOf = s => BAR.findIndex(b => s.slice(11, 16) === b);
          const d = barOf(t.stamp) - barOf(t.signalAt);
          if (d >= 0) gap += d;
        }
      }
    }
  }
  console.log(`  ${name.padEnd(6)} 买入 ${buys} 笔  规划 ${planned}  成交率 ${(buys / planned * 100).toFixed(1)}%  ` +
    `限价让利 ${(give / buys).toFixed(3)} 元/股  信号→成交 ${(gap / buys).toFixed(2)} 根`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/final-candidate.json',
  JSON.stringify(out, (k, v) => (k === 'rows' ? undefined : v), 1));
console.log();
console.log('saved final-candidate.json');
