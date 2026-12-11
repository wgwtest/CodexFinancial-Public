// 窗口候选深度检验：[2,3]（10:30+11:00）8 个单元收益全不劣，但逐组合回撤有 4 个恶化。
// 这里看清回撤变化的绝对幅度、发生位置，以及预热长度敏感性与邻域稳健性。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../../market/adapters/backtest-input.mjs';
import { runBacktest } from '../../application/backtest-service.mjs';
import { marketDirectory } from '../../storage/paths.mjs';
import fs from 'node:fs';

const BAR = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const inputCache = new Map();
function inputFor(symbol, warmup = '2024-11-04') {
  const key = symbol + '@' + warmup;
  if (!inputCache.has(key)) {
    const market = repository.get(symbol);
    inputCache.set(key, toBacktestInput({
      ...market,
      days: market.days.filter(d => d.date >= warmup),
      actions: market.actions.filter(a => a.date >= warmup),
    }));
  }
  return inputCache.get(key);
}

const CANDIDATES = [
  ['基线 [1,4]', null],
  ['[2,3] 10:30+11:00', { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } }],
  ['[2,3,6] +14:00', { rules: { betaSlots: [0, 1, 4] }, execution: { delay: 2 } }],
  ['[2] 仅10:30', { rules: { betaSlots: [0] }, execution: { delay: 2 } }],
  ['[3] 仅11:00', { rules: { betaSlots: [0] }, execution: { delay: 3 } }],
];

console.log('=== 逐组合回撤变化明细（两年合并）===');
for (const [name, patch] of CANDIDATES) {
  const strategy = patch ? variant(patch) : baseStrategy;
  console.log(name);
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const b = evaluate(baseStrategy, symbol, profileId, WINDOWS.both);
      const c = evaluate(strategy, symbol, profileId, WINDOWS.both);
      const d = c.net - b.net;
      const dd = c.maxDDPct - b.maxDDPct;
      console.log(`  ${symbol} p${profileId}: 净额 ${b.net.toFixed(0).padStart(6)} -> ${c.net.toFixed(0).padStart(6)} ` +
        `(${(d >= 0 ? '+' : '') + d.toFixed(0).padStart(6)}) | 回撤 ${b.maxDDPct.toFixed(2)}% -> ${c.maxDDPct.toFixed(2)}% ` +
        `(${(dd >= 0 ? '+' : '') + dd.toFixed(2)}) ${dd > 1e-6 ? '恶化' : 'ok'} | 成交 ${b.trades} -> ${c.trades}`);
    }
  }
}
console.log();

console.log('=== 预热长度敏感性（2026，候选 vs 基线）===');
for (const warmup of ['2025-11-03', '2024-11-04']) {
  console.log(`预热自 ${warmup}`);
  for (const [name, patch] of CANDIDATES) {
    const strategy = patch ? variant(patch) : baseStrategy;
    let baseNet = 0, candNet = 0;
    for (const symbol of SYMBOLS) {
      for (const profileId of PROFILES) {
        const w = { from: '2026-01-05', to: '2026-12-09' };
        baseNet += runBacktest(inputFor(symbol, warmup), { strategy: baseStrategy, profileId, from: w.from, to: w.to }).summary.liquidationNet;
        candNet += runBacktest(inputFor(symbol, warmup), { strategy, profileId, from: w.from, to: w.to }).summary.liquidationNet;
      }
    }
    console.log(`  ${name.padEnd(20)} ${candNet.toFixed(0).padStart(7)}  较基线 ${(candNet - baseNet >= 0 ? '+' : '') + (candNet - baseNet).toFixed(0)}`);
  }
}
console.log();

console.log('=== 邻域稳健性（围绕 [2,3]）===');
const NEIGHBORS = [
  ['[2,3] 候选', { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } }],
  ['[1,2,3]', { rules: { betaSlots: [0, 1, 2] }, execution: { delay: 1 } }],
  ['[2,3,4]', { rules: { betaSlots: [0, 1, 2] }, execution: { delay: 2 } }],
  ['[2,3,5]', { rules: { betaSlots: [0, 1, 3] }, execution: { delay: 2 } }],
  ['[2,3,7]', { rules: { betaSlots: [0, 1, 5] }, execution: { delay: 2 } }],
  ['[1,3]', { rules: { betaSlots: [0, 2] }, execution: { delay: 1 } }],
  ['[2,4]', { rules: { betaSlots: [0, 2] }, execution: { delay: 2 } }],
];
for (const [name, patch] of NEIGHBORS) {
  const strategy = variant(patch);
  const agg = {};
  for (const [k, w] of Object.entries(WINDOWS)) {
    const rows = [];
    for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
      const r = evaluate(strategy, symbol, profileId, w);
      rows.push({ net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
    }
    agg[k] = {
      net: rows.reduce((s, r) => s + r.net, 0),
      worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
      trades: rows.reduce((s, r) => s + r.trades, 0),
    };
  }
  const b = {};
  for (const [k, w] of Object.entries(WINDOWS)) {
    const rows = [];
    for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
      const r = evaluate(baseStrategy, symbol, profileId, w);
      rows.push({ net: r.net, maxDDPct: r.maxDDPct });
    }
    b[k] = { net: rows.reduce((s, r) => s + r.net, 0), worstDDPct: Math.max(...rows.map(r => r.maxDDPct)) };
  }
  console.log(`  ${name.padEnd(12)} 合并 ${(agg.both.net - b.both.net >= 0 ? '+' : '') + (agg.both.net - b.both.net).toFixed(0).padStart(6)}  ` +
    `2025 ${(agg.y2025.net - b.y2025.net >= 0 ? '+' : '') + (agg.y2025.net - b.y2025.net).toFixed(0).padStart(6)}  ` +
    `2026 ${(agg.y2026.net - b.y2026.net >= 0 ? '+' : '') + (agg.y2026.net - b.y2026.net).toFixed(0).padStart(6)}  ` +
    `回撤 ${agg.both.worstDDPct.toFixed(2)}%  成交 ${agg.both.trades}`);
}
console.log();

console.log('=== 窗口结构与成交时点分布（[2,3] 候选）===');
const cand = variant({ rules: { betaSlots: [0, 1] }, execution: { delay: 2 } });
for (const [name, strategy] of [['基线', baseStrategy], ['候选 [2,3]', cand]]) {
  const dist = {};
  let total = 0;
  for (const symbol of SYMBOLS) {
    const market = repository.get(symbol);
    const input = toBacktestInput(market);
    for (const profileId of PROFILES) {
      const result = runBacktest(input, { strategy, profileId, from: WINDOWS.both.from, to: WINDOWS.both.to });
      for (const t of result.trades) {
        if (t.side !== 'buy') continue;
        const time = t.stamp.slice(11, 16);
        dist[time] = (dist[time] ?? 0) + 1;
        total++;
      }
    }
  }
  const parts = Object.entries(dist).sort().map(([t, n]) => `${t}:${n}`).join('  ');
  console.log(`  ${name.padEnd(10)} 买入 ${total} 笔  ${parts}`);
}
