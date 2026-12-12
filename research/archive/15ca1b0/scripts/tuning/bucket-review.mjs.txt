// 分档复核：按两年区间涨跌幅档位检验策略表现，回答「策略在什么市况下成立」。
// 口径与 scripts/tuning/new-symbols.mjs 一致：2025 全年、2026 至今、两年合并，两个显式模拟本金。
import fs from 'node:fs';
import { runBacktest, resolveBacktestInput } from '../../application/backtest-service.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import { marketDirectory } from '../../storage/paths.mjs';

const ROOT = new URL('../../', import.meta.url);
const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', ROOT));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const load = name => validateStrategy(
  createStrategyRepository(new URL('./strategy/config/' + name + '.json', ROOT)).read());

const STRATEGIES = [
  ['基线', load('b7-high')],
  ['窗口', load('b7-high-window')],
];
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025 全年' },
  y2026: { from: '2026-01-05', to: '2026-12-10', label: '2026 至今' },
  both: { from: '2025-01-02', to: '2026-12-10', label: '两年合并' },
};
const CAPITALS = (process.env.TRADELAB_CAPITALS ?? '100000,1000000')
  .split(',').map(Number).filter(value => Number.isFinite(value) && value > 0);

// 档位按两年合并区间的标的涨跌幅划分；buyHold 由行情实算，不写死。
const BUCKETS = [
  ['暴涨', 100, Infinity],
  ['大涨', 50, 100],
  ['中涨', 20, 50],
  ['小涨', 5, 20],
  ['持平', -5, 5],
  ['小跌', -20, -5],
  ['中跌', -40, -20],
  ['大跌', -Infinity, -40],
];
const bucketOf = pct => BUCKETS.find(([, lo, hi]) => pct >= lo && pct < hi)[0];

const instruments = catalog.list().filter(instrument => repository.get(instrument.symbol));
if (!instruments.length) throw new Error('没有可用行情缓存，请先同步');

const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const money = v => v.toFixed(0).padStart(7);

// 标的自身的区间收益：用收盘价 ÷ 除权参考价逐日连乘，等价于前复权口径。
// 直接比首尾收盘价会被分红送转扭曲（例如送转后看似暴跌），不能用来分档。
function totalReturn(market, [from, to]) {
  const days = market.days.filter(day => day.date >= from && day.date <= to);
  if (days.length < 2) return null;
  let value = 1;
  for (let i = 1; i < days.length; i++) value *= days[i].close / days[i].reference;
  return (value - 1) * 100;
}

const inputs = new Map(instruments.map(instrument =>
  [instrument.symbol, resolveBacktestInput(repository.get(instrument.symbol))]));

const rows = [];
for (const instrument of instruments) {
  const market = repository.get(instrument.symbol);
  const hold = totalReturn(market, [WINDOWS.both.from, WINDOWS.both.to]);
  if (hold === null) continue;
  for (const capital of CAPITALS) {
    const row = {
      symbol: instrument.symbol, name: instrument.name, capital,
      buyHold: hold, bucket: bucketOf(hold),
    };
    for (const [key, window] of Object.entries(WINDOWS)) {
      for (const [label, strategy] of STRATEGIES) {
        const result = runBacktest(inputs.get(instrument.symbol), {
          strategy, capital, from: window.from, to: window.to,
        });
        const s = result.summary;
        row[key + '·' + label] = {
          net: s.liquidationNet, returnPct: s.liquidationNet / s.capital * 100,
          maxDDPct: s.maxDDPct, trades: result.trades.length, capital: s.capital,
          closedCycles: s.closedCycles, profitableCycles: s.profitableCycles,
          meanExposure: s.meanExposure,
        };
      }
      row[key + '·持有'] = totalReturn(market, [window.from, window.to]);
    }
    rows.push(row);
  }
}

// 档位汇总：每档的标的收益、基线与窗口方案。
console.log('=== 档位汇总（两年合并 2025-01-02 ~ 2026-12-10，两个模拟本金合计）===');
console.log('档位    标的数  标的收益    基线        窗口        窗口-基线   盈利单元');
const summary = [];
for (const [label] of BUCKETS) {
  const inBucket = rows.filter(row => row.bucket === label);
  if (!inBucket.length) continue;
  const sum = (rowsOf, pick) => rowsOf.reduce((total, row) => total + pick(row), 0);
  const rate = (name) => {
    const net = sum(inBucket, row => row['both·' + name].net);
    const capital = sum(inBucket, row => row['both·' + name].capital);
    return net / capital * 100;
  };
  const baseRate = rate('基线'), windowRate = rate('窗口');
  const symbols = new Set(inBucket.map(row => row.symbol));
  const holdAvg = sum(inBucket, row => row.buyHold) / inBucket.length;
  const profitable = inBucket.filter(row => row['both·窗口'].net > 0).length;
  summary.push({
    bucket: label, symbols: symbols.size, units: inBucket.length,
    symbolReturn: holdAvg, base: baseRate, window: windowRate,
    delta: windowRate - baseRate, profitable,
  });
  console.log(`${label.padEnd(4)}  ${String(symbols.size).padStart(4)}   ${pct(holdAvg).padStart(8)}  ` +
    `${pct(baseRate).padStart(9)}  ${pct(windowRate).padStart(9)}  ` +
    `${pct(windowRate - baseRate).padStart(9)}   ${profitable}/${inBucket.length}`);
}

// 逐证券明细：每只标的在两年合并窗口上的表现。
console.log();
console.log('=== 逐证券明细（两年合并，窗口方案）===');
for (const instrument of instruments) {
  const mine = rows.filter(row => row.symbol === instrument.symbol);
  if (!mine.length) continue;
  const total = (name, field) => mine.reduce((sum, row) => sum + row['both·' + name][field], 0);
  const net = total('窗口', 'net'), baseNet = total('基线', 'net');
  const capital = total('窗口', 'capital');
  const exposure = total('基线', 'meanExposure') / total('基线', 'capital') * 100;
  console.log(`  ${instrument.symbol} ${instrument.name.padEnd(6)} ${mine[0].bucket}  ` +
    `标的 ${pct(mine[0].buyHold).padStart(8)}  基线 ${pct(baseNet / capital * 100).padStart(8)}  ` +
    `窗口 ${pct(net / capital * 100).padStart(8)}  回撤 ${Math.max(...mine.map(r => r['both·窗口'].maxDDPct)).toFixed(2)}%  ` +
    `成交 ${String(total('窗口', 'trades')).padStart(3)}  ` +
    `周期 ${total('窗口', 'profitableCycles')}/${total('窗口', 'closedCycles')} 盈利  平均投入 ${exposure.toFixed(1)}%`);
}

// 窗口方案 vs 基线逐单元。
console.log();
console.log('=== 窗口方案 vs 基线（逐证券 × 情景，两年合并）===');
const worse = rows.filter(row => row['both·窗口'].net < row['both·基线'].net - 1e-6).length;
const ddWorse = rows.filter(row => row['both·窗口'].maxDDPct > row['both·基线'].maxDDPct + 1e-6).length;
console.log(`  收益变差 ${worse}/${rows.length}，回撤恶化 ${ddWorse}/${rows.length}`);

// 分窗口看策略绝对盈亏。
console.log();
console.log('=== 分窗口（窗口方案，全部标的合计）===');
for (const [key, window] of Object.entries(WINDOWS)) {
  const net = rows.reduce((sum, row) => sum + row[key + '·窗口'].net, 0);
  const capital = rows.reduce((sum, row) => sum + row[key + '·窗口'].capital, 0);
  const baseNet = rows.reduce((sum, row) => sum + row[key + '·基线'].net, 0);
  const profitable = rows.filter(row => row[key + '·窗口'].net > 0).length;
  console.log(`  ${window.label.padEnd(6)}: 窗口 ${money(net)} (${pct(net / capital * 100)})  ` +
    `基线 ${money(baseNet)} (${pct(baseNet / capital * 100)})  盈利单元 ${profitable}/${rows.length}`);
}

const target = process.env.TRADELAB_REPORT ??
  '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/bucket-review.json';
fs.writeFileSync(target, JSON.stringify({ summary, rows }, null, 1));
console.log();
console.log('saved ' + target);
