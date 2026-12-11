// 信号质量复核：回答「策略能否同时追高与避跌」。
// 在分档样本上做三件事：单元级分组、机制变体对比、入场信号方向性检验。
// 口径与 scripts/tuning/bucket-review.mjs 一致：2025 全年、2026 至今、两年合并，两个资金情景。
import fs from 'node:fs';
import { runBacktest, resolveBacktestInput } from '../../application/backtest-service.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import { legacyReplayPresets } from '../../strategy/legacy-replay-presets.mjs';
import { marketDirectory } from '../../storage/paths.mjs';

const ROOT = new URL('../../', import.meta.url);
const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', ROOT));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const windowStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high-window.json', ROOT)).read());

/** 在窗口方案上叠加覆盖项，返回新的已校验策略文件（不改策略文件本身）。 */
function variant(overrides = {}, profileRules = {}) {
  const next = {
    ...windowStrategy,
    rules: { ...windowStrategy.rules, ...(overrides.rules ?? {}) },
    risk: { ...windowStrategy.risk, ...(overrides.risk ?? {}) },
    profiles: {},
  };
  for (const [id, profile] of Object.entries(legacyReplayPresets(windowStrategy))) {
    next.profiles[id] = { ...profile, rules: { ...(profile.rules ?? {}), ...(profileRules.rules ?? {}) } };
  }
  return validateStrategy(next);
}

const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025' },
  y2026: { from: '2026-01-05', to: '2026-12-10', label: '2026' },
  both: { from: '2025-01-02', to: '2026-12-10', label: '两年' },
};
const PROFILES = ['32', '64'];
const HORIZON = [1, 5, 10, 20];

const instruments = catalog.list().filter(instrument => repository.get(instrument.symbol));
if (!instruments.length) throw new Error('没有可用行情缓存，请先同步');
const inputs = new Map(instruments.map(instrument =>
  [instrument.symbol, resolveBacktestInput(repository.get(instrument.symbol))]));

const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const winRate = values => values.filter(value => value > 0).length / values.length * 100;

/** 标的区间收益：收盘价 ÷ 除权参考价逐日连乘，等价于前复权口径。 */
function totalReturn(market, [from, to]) {
  const days = market.days.filter(day => day.date >= from && day.date <= to);
  if (days.length < 2) return null;
  let value = 1;
  for (let i = 1; i < days.length; i++) value *= days[i].close / days[i].reference;
  return (value - 1) * 100;
}

/**
 * 买入日收盘 → +h 日收盘的复权收益。
 * 必须以买入日收盘价为基点：用前一日收盘（reference）做基点会把买入当天的日内波动算进去，
 * 那段波动发生在下单之前，不属于信号的后续表现。
 */
function forwardReturn(days, index, horizon) {
  if (index + horizon >= days.length) return null;
  let value = 1;
  for (let k = index + 1; k <= index + horizon; k++) value *= days[k].close / days[k].reference;
  return (value - 1) * 100;
}

// ── 1. 单元级分组：策略收益与标的涨跌方向的关系 ──────────────────────────
const units = [];
for (const instrument of instruments) {
  const market = repository.get(instrument.symbol);
  for (const profileId of PROFILES) {
    for (const [key, window] of Object.entries(WINDOWS)) {
      const result = runBacktest(inputs.get(instrument.symbol), {
        strategy: windowStrategy, profileId, from: window.from, to: window.to,
      });
      const s = result.summary;
      units.push({
        symbol: instrument.symbol, name: instrument.name, profileId, window: key,
        hold: totalReturn(market, [window.from, window.to]),
        net: s.liquidationNet, capital: s.capital, maxDDPct: s.maxDDPct,
        trades: result.trades.length, closed: s.closedCycles,
        profitable: s.profitableCycles, exposure: s.meanExposure,
      });
    }
  }
}
const rate = group => group.reduce((sum, u) => sum + u.net, 0) /
  group.reduce((sum, u) => sum + u.capital, 0) * 100;
const exposureOf = group => group.reduce((sum, u) => sum + u.exposure, 0) /
  group.reduce((sum, u) => sum + u.capital, 0) * 100;

console.log(`=== 1. 单元级分组（${units.length} 个单元 = ${instruments.length} 证券 × ${PROFILES.length} 情景 × 3 窗口）===`);
console.log('标的涨跌      单元数  标的均值    策略收益率   盈利单元  盈利周期占比  平均投入');
const grouped = [];
for (const [label, predicate] of [
  ['上涨', u => u.hold > 0],
  ['下跌', u => u.hold <= 0],
  ['  涨 ≥20%', u => u.hold >= 20],
  ['  涨 5~20%', u => u.hold >= 5 && u.hold < 20],
  ['  持平 ±5%', u => u.hold > -5 && u.hold < 5],
  ['  跌 5~20%', u => u.hold <= -5 && u.hold > -20],
  ['  跌 ≥20%', u => u.hold <= -20],
]) {
  const group = units.filter(predicate);
  if (!group.length) continue;
  const closed = group.reduce((sum, u) => sum + u.closed, 0);
  const profitable = group.reduce((sum, u) => sum + u.profitable, 0);
  const row = {
    label, units: group.length,
    hold: mean(group.map(u => u.hold)), rate: rate(group),
    winning: group.filter(u => u.net > 0).length,
    cycleWinRate: closed ? profitable / closed * 100 : 0,
    exposure: exposureOf(group),
  };
  grouped.push(row);
  console.log(`${label.padEnd(12)} ${String(row.units).padStart(5)}  ${pct(row.hold).padStart(9)}  ${pct(row.rate).padStart(10)}  ` +
    `${String(row.winning).padStart(4)}/${String(row.units).padEnd(3)}  ${row.cycleWinRate.toFixed(1).padStart(9)}%  ${row.exposure.toFixed(1).padStart(7)}%`);
}

// 相关系数：策略赚多少与标的涨跌是否相关。
function correlation(xs, ys) {
  const n = xs.length, mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}
const both = units.filter(u => u.window === 'both');
const symbolLevel = instruments.map(instrument => {
  const mine = both.filter(u => u.symbol === instrument.symbol);
  const capital = mine.reduce((sum, u) => sum + u.capital, 0);
  return {
    hold: mine[0].hold,
    rate: mine.reduce((sum, u) => sum + u.net, 0) / capital * 100,
  };
});
console.log(`\n证券级相关系数（标的收益 vs 策略收益率）：${correlation(symbolLevel.map(r => r.hold), symbolLevel.map(r => r.rate)).toFixed(3)}`);

// ── 2. 机制变体：能否同时追高与避跌 ──────────────────────────────────────
const VARIANTS = [
  ['窗口(现状)', windowStrategy],
  ['趋势过滤 trend', variant({ rules: { betaRegime: 'trend' } })],
  ['稳定过滤 stable', variant({ rules: { betaRegime: 'stable' } })],
  ['追高 breakout', variant({ rules: { betaEntry: 'breakout' } })],
  ['突破回踩 retest', variant({ rules: { betaEntry: 'breakoutRetest' } })],
  ['状态切换 switch', variant({
    rules: {
      betaEntry: 'regimeSwitch',
      betaTrendEntry: 'breakout', betaCounterEntry: 'priorBand',
      betaTrendSlots: [0, 1], betaCounterSlots: [0, 1], betaTrendPremium: 0,
    },
  })],
  ['趋势过滤+2倍仓', variant({ rules: { betaRegime: 'trend' } }, { rules: { betaWeights: [0.23, 0.29, 0.38] } })],
];

console.log('\n=== 2. 机制变体（两年合并，按标的涨跌方向分组）===');
console.log('变体              两年合计   上涨单元        下跌单元        回撤    平均投入   成交   盈利周期');
const variants = [];
for (const [label, strategy] of VARIANTS) {
  const own = [];
  for (const instrument of instruments) {
    const market = repository.get(instrument.symbol);
    for (const profileId of PROFILES) {
      const result = runBacktest(inputs.get(instrument.symbol), {
        strategy, profileId, from: WINDOWS.both.from, to: WINDOWS.both.to,
      });
      const s = result.summary;
      own.push({
        hold: totalReturn(market, [WINDOWS.both.from, WINDOWS.both.to]),
        net: s.liquidationNet, capital: s.capital, maxDDPct: s.maxDDPct,
        trades: result.trades.length, closed: s.closedCycles,
        profitable: s.profitableCycles, exposure: s.meanExposure,
      });
    }
  }
  const up = own.filter(u => u.hold > 0), down = own.filter(u => u.hold <= 0);
  const row = {
    label, all: rate(own), up: up.length ? rate(up) : null, down: down.length ? rate(down) : null,
    maxDD: Math.max(...own.map(u => u.maxDDPct)), exposure: exposureOf(own),
    trades: own.reduce((sum, u) => sum + u.trades, 0),
    profitable: own.reduce((sum, u) => sum + u.profitable, 0),
    closed: own.reduce((sum, u) => sum + u.closed, 0),
  };
  variants.push(row);
  const cell = (value, group) => value === null ? '     n/a      ' :
    `${pct(value).padStart(7)}(${String(group.filter(u => u.net > 0).length).padStart(2)}/${String(group.length).padEnd(2)})`;
  console.log(`${label.padEnd(16)} ${pct(row.all).padStart(8)}  ${cell(row.up, up)}  ${cell(row.down, down)}  ` +
    `${row.maxDD.toFixed(1).padStart(5)}%  ${row.exposure.toFixed(1).padStart(7)}%  ${String(row.trades).padStart(5)}  ${row.profitable}/${row.closed}`);
}

// ── 3. 入场信号方向性检验 ────────────────────────────────────────────────
// 策略的入场时点是否优于随机时点。信号后收益与无条件基准用同一算法，可直接相减。
const signalReturns = { all: [], first: [] };
const baselineReturns = [];
for (const instrument of instruments) {
  const days = repository.get(instrument.symbol).days;
  const index = new Map(days.map((day, i) => [day.date, i]));
  const result = runBacktest(inputs.get(instrument.symbol), {
    strategy: windowStrategy, profileId: '32', from: WINDOWS.both.from, to: WINDOWS.both.to,
  });
  for (const trade of result.trades) {
    if (trade.side !== 'buy') continue;
    const i = index.get(String(trade.stamp).slice(0, 10));
    if (i === undefined) continue;
    for (const horizon of HORIZON) {
      const value = forwardReturn(days, i, horizon);
      if (value === null) continue;
      signalReturns.all.push([horizon, value]);
      if (trade.step === 0) signalReturns.first.push([horizon, value]);
    }
  }
  const start = index.get(WINDOWS.both.from) ?? 0;
  for (let i = start; i < days.length - 20; i++) {
    for (const horizon of HORIZON) {
      const value = forwardReturn(days, i, horizon);
      if (value !== null) baselineReturns.push([horizon, value]);
    }
  }
}

console.log('\n=== 3. 入场信号方向性（买入日收盘 → +h 日收盘，复权；基准为同期全部交易日）===');
console.log('持有期   信号均值    中位数     胜率   | 基准均值    中位数     胜率   | 均值差');
const signalQuality = [];
for (const horizon of HORIZON) {
  const signal = signalReturns.all.filter(([h]) => h === horizon).map(([, value]) => value);
  const baseline = baselineReturns.filter(([h]) => h === horizon).map(([, value]) => value);
  const row = {
    horizon, n: signal.length,
    signalMean: mean(signal), signalMedian: median(signal), signalWin: winRate(signal),
    baselineMean: mean(baseline), baselineMedian: median(baseline), baselineWin: winRate(baseline),
    delta: mean(signal) - mean(baseline),
  };
  signalQuality.push(row);
  console.log(`+${String(horizon).padStart(2)}日  ${pct(row.signalMean).padStart(9)} ${pct(row.signalMedian).padStart(9)} ${row.signalWin.toFixed(1).padStart(6)}% | ` +
    `${pct(row.baselineMean).padStart(9)} ${pct(row.baselineMedian).padStart(9)} ${row.baselineWin.toFixed(1).padStart(6)}% | ${pct(row.delta).padStart(8)}  (n=${row.n})`);
}

// 逐证券：信号是否稳定劣于基准，还是被少数标的拖累。
const perSymbol = [];
for (const instrument of instruments) {
  const days = repository.get(instrument.symbol).days;
  const index = new Map(days.map((day, i) => [day.date, i]));
  const result = runBacktest(inputs.get(instrument.symbol), {
    strategy: windowStrategy, profileId: '32', from: WINDOWS.both.from, to: WINDOWS.both.to,
  });
  const signal = [], baseline = [];
  for (const trade of result.trades) {
    if (trade.side !== 'buy') continue;
    const i = index.get(String(trade.stamp).slice(0, 10));
    if (i === undefined) continue;
    const value = forwardReturn(days, i, 10);
    if (value !== null) signal.push(value);
  }
  const start = index.get(WINDOWS.both.from) ?? 0;
  for (let i = start; i < days.length - 20; i++) {
    const value = forwardReturn(days, i, 10);
    if (value !== null) baseline.push(value);
  }
  if (!signal.length) continue;
  perSymbol.push({
    symbol: instrument.symbol, name: instrument.name, n: signal.length,
    signal: mean(signal), baseline: mean(baseline), delta: mean(signal) - mean(baseline),
  });
}
const worse = perSymbol.filter(row => row.delta < 0).length;
console.log(`\n逐证券（+10日）：信号劣于基准 ${worse}/${perSymbol.length} 只，平均差 ${pct(mean(perSymbol.map(r => r.delta)))}`);

const target = process.env.TRADELAB_REPORT ??
  '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/signal-quality.json';
fs.writeFileSync(target, JSON.stringify({
  grouped, correlation: correlation(symbolLevel.map(r => r.hold), symbolLevel.map(r => r.rate)),
  variants, signalQuality, perSymbol,
}, null, 1));
console.log('\nsaved ' + target);
