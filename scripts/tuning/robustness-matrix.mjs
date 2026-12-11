// 稳健性矩阵：策略文件 × 年份 × ATR 预热起点。
// 候选参数若只在「某一年 + 某个预热起点」下占优，就说明优势来自偶然而非结构。
import { baseStrategy, SYMBOLS, PROFILES } from './harness.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../../market/adapters/backtest-input.mjs';
import { runBacktest } from '../../application/backtest-service.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import { marketDirectory } from '../../storage/paths.mjs';
import fs from 'node:fs';

const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const load = name => validateStrategy(
  createStrategyRepository(new URL('../../strategy/config/' + name + '.json', import.meta.url)).read());

const STRATEGIES = { 基线: baseStrategy, 候选A: load('b7-high-tuned-a'), 候选B: load('b7-high-tuned-b') };
// 短预热起点 2025-11-03 是旧缓存口径，ATR 只有 14 天，无法覆盖 2025 年，只对 2026 有意义。
const WARMUPS = { 短预热: '2025-11-03', 长预热: '2024-11-04' };
const YEARS = {
  '2025': { from: '2025-01-02', to: '2025-12-31', warmups: ['长预热'] },
  '2026': { from: '2026-01-05', to: '2026-12-09', warmups: ['短预热', '长预热'] },
};

const inputs = new Map();
function inputFor(symbol, warmup) {
  const key = symbol + '@' + warmup;
  if (!inputs.has(key)) {
    const market = repository.get(symbol);
    inputs.set(key, toBacktestInput({
      ...market,
      days: market.days.filter(day => day.date >= warmup),
      actions: market.actions.filter(action => action.date >= warmup),
    }));
  }
  return inputs.get(key);
}

const capitalOf = profileId => (profileId === '64' ? 157568 : 78784);
function run(strategy, warmup, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const result = runBacktest(inputFor(symbol, warmup), { strategy, profileId, from: window.from, to: window.to });
      rows.push({
        symbol, profileId,
        net: result.summary.liquidationNet,
        returnPct: result.summary.liquidationNet / result.summary.capital * 100,
        maxDDPct: result.summary.maxDDPct,
        trades: result.trades.length,
      });
    }
  }
  const capital = rows.reduce((sum, r) => sum + capitalOf(r.profileId), 0);
  const net = rows.reduce((sum, r) => sum + r.net, 0);
  return { rows, net, returnPct: net / capital * 100, worstDDPct: Math.max(...rows.map(r => r.maxDDPct)), trades: rows.reduce((s, r) => s + r.trades, 0) };
}

const matrix = {};
console.log('=== 稳健性矩阵：策略文件 × 年份 × 预热起点（四组合合计）===');
console.log();
for (const [year, window] of Object.entries(YEARS)) {
  for (const warmupName of window.warmups) {
    const warmup = WARMUPS[warmupName];
    console.log(`${year} 年 / ${warmupName}（预热自 ${warmup}）`);
    const base = run(STRATEGIES.基线, warmup, window);
    matrix[year + '/' + warmupName] = {};
    for (const [name, strategy] of Object.entries(STRATEGIES)) {
      const s = run(strategy, warmup, window);
      matrix[year + '/' + warmupName][name] = s;
      const delta = s.net - base.net;
      console.log(`  ${name.padEnd(6)} 净额 ${s.net.toFixed(0).padStart(7)}  收益 ${(s.returnPct >= 0 ? '+' : '') + s.returnPct.toFixed(2)}%`.padEnd(48) +
        `  最差回撤 ${s.worstDDPct.toFixed(2)}%  成交 ${s.trades}` +
        (name === '基线' ? '' : `  | 较基线 ${delta >= 0 ? '+' : ''}${delta.toFixed(0)}`));
    }
    console.log();
  }
}

console.log('=== 候选是否占优（3 个年份×预热单元）===');
for (const name of ['候选A', '候选B']) {
  let wins = 0, total = 0;
  for (const [cell, set] of Object.entries(matrix)) {
    total++;
    const better = set[name].net > set.基线.net;
    if (better) wins++;
    console.log(`  ${name} ${cell.padEnd(12)} ${set.基线.net.toFixed(0)} -> ${set[name].net.toFixed(0)}  ${better ? '占优' : '落后'}`);
  }
  console.log(`  ${name}: ${wins}/${total} 个单元占优`);
  console.log();
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/robustness-matrix.json',
  JSON.stringify(matrix, (k, v) => (k === 'rows' ? undefined : v), 1));
console.log('saved robustness-matrix.json');
