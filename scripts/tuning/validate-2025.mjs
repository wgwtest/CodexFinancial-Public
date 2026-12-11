// 2025 全年验证：调优只在 2026 年数据上做过，2025 年是完全没有参与搜索的样本外年份。
// 用同一套评估口径（收益按本金加权、回撤取最差、跨标的最小收益）在 2025 上复核基线与两个候选。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import fs from 'node:fs';

const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const capitalOf = profileId => (profileId === '64' ? 157568 : 78784);

const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025 全年' },
  h1: { from: '2025-01-02', to: '2025-06-30', label: '2025 上半年' },
  h2: { from: '2025-07-01', to: '2025-12-31', label: '2025 下半年' },
  q1: { from: '2025-01-02', to: '2025-03-31', label: '2025 Q1' },
  q2: { from: '2025-04-01', to: '2025-06-30', label: '2025 Q2' },
  q3: { from: '2025-07-01', to: '2025-09-30', label: '2025 Q3' },
  q4: { from: '2025-10-01', to: '2025-12-31', label: '2025 Q4' },
};

const load = name => validateStrategy(
  createStrategyRepository(new URL('../../strategy/config/' + name + '.json', import.meta.url)).read());

const STRATEGIES = {
  基线: baseStrategy,
  候选A: load('b7-high-tuned-a'),
  候选B: load('b7-high-tuned-b'),
};

/** 汇总一个策略文件在某个区间、全部证券与情景上的表现。 */
function summarize(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      rows.push({ symbol, profileId, ...evaluate(strategy, symbol, profileId, window) });
    }
  }
  const capital = rows.reduce((sum, r) => sum + capitalOf(r.profileId), 0);
  const net = rows.reduce((sum, r) => sum + r.net, 0);
  return {
    rows,
    net,
    returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    minReturnPct: Math.min(...rows.map(r => r.returnPct)),
    trades: rows.reduce((sum, r) => sum + r.trades, 0),
    profitable: rows.filter(r => r.net > 0).length,
    total: rows.length,
  };
}

const out = { generatedAt: new Date().toISOString(), windows: {}, strategies: {} };

console.log('=== 2025 全年（样本外，未参与任何调优）===');
console.log();
const baseFull = summarize(STRATEGIES.基线, WINDOWS.y2025);
for (const [name, strategy] of Object.entries(STRATEGIES)) {
  const s = summarize(strategy, WINDOWS.y2025);
  out.strategies[name] = { full: s };
  const delta = s.net - baseFull.net;
  console.log(`${name.padEnd(6)} 收益 ${pct(s.returnPct)}  净额 ${s.net.toFixed(0)}  最差回撤 ${s.worstDDPct.toFixed(2)}%  ` +
    `成交 ${s.trades}  盈利组合 ${s.profitable}/${s.total}` +
    (name === '基线' ? '' : `  | 较基线 ${delta >= 0 ? '+' : ''}${delta.toFixed(0)}`));
}
console.log();

console.log('=== 逐组合明细（2025 全年）===');
for (const [name, strategy] of Object.entries(STRATEGIES)) {
  const s = out.strategies[name].full;
  console.log(name);
  for (const r of s.rows) {
    console.log(`  ${r.symbol} p${r.profileId}: 净额 ${r.net.toFixed(2)}  收益 ${pct(r.returnPct)}  ` +
      `回撤 ${r.maxDDPct.toFixed(2)}%  成交 ${r.trades}  周期 ${r.closedCycles}(盈${r.profitableCycles}/亏${r.lossCycles})  ` +
      `最大占用 ${r.maxDeployedPct.toFixed(1)}%  敞口 ${(r.exposedFraction * 100).toFixed(1)}%  费用 ${r.fees.toFixed(0)}`);
  }
}
console.log();

console.log('=== 半年度与季度（收益按本金加权，回撤取最差）===');
for (const [key, window] of Object.entries(WINDOWS)) {
  if (key === 'y2025') continue;
  const line = [];
  for (const [name, strategy] of Object.entries(STRATEGIES)) {
    const s = summarize(strategy, window);
    out.strategies[name][key] = { returnPct: s.returnPct, worstDDPct: s.worstDDPct, trades: s.trades, net: s.net };
    line.push(`${name} ${pct(s.returnPct)}/${s.worstDDPct.toFixed(2)}%`);
  }
  console.log(`  ${window.label.padEnd(10)} ${line.join('   ')}`);
}
console.log();

console.log('=== 逐组合不劣检验（2025 全年，候选 vs 基线）===');
const baseRows = baseFull.rows;
for (const name of ['候选A', '候选B']) {
  const rows = out.strategies[name].full.rows;
  let worse = 0, ddWorse = 0;
  for (let i = 0; i < rows.length; i++) {
    const d = rows[i].net - baseRows[i].net;
    const dd = rows[i].maxDDPct - baseRows[i].maxDDPct;
    if (d < -1e-6) worse++;
    if (dd > 1e-6) ddWorse++;
    console.log(`  ${name} ${rows[i].symbol} p${rows[i].profileId}: ${baseRows[i].net.toFixed(0)} -> ${rows[i].net.toFixed(0)} ` +
      `(${d >= 0 ? '+' : ''}${d.toFixed(0)}) ${d >= -1e-6 ? 'ok' : '变差'} | 回撤 ${baseRows[i].maxDDPct.toFixed(2)}% -> ` +
      `${rows[i].maxDDPct.toFixed(2)}% ${dd > 1e-6 ? '恶化' : 'ok'}`);
  }
  out.strategies[name].cellsWorse = worse;
  out.strategies[name].cellsDdWorse = ddWorse;
  console.log(`  ${name}: 收益变差组合 ${worse}/4，回撤恶化组合 ${ddWorse}/4`);
}
console.log();

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/validate-2025.json',
  JSON.stringify(out, (k, v) => (k === 'rows' ? undefined : v), 1));
console.log('saved validate-2025.json');
