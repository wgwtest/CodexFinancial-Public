// 新标的复核：在新增证券上重跑四套策略文件，检验下单窗口方案是否仍然成立。
// 口径与既有跨年复核一致：2025 全年、2026 至今、两年合并，两个显式模拟本金。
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
  ['候选A', load('b7-high-tuned-a')],
  ['候选B', load('b7-high-tuned-b')],
];
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31', label: '2025 全年' },
  y2026: { from: '2026-01-05', to: '2026-12-10', label: '2026 至今' },
  both: { from: '2025-01-02', to: '2026-12-10', label: '两年合并' },
};
const CAPITALS = (process.env.TRADELAB_CAPITALS ?? '100000,1000000')
  .split(',').map(Number).filter(value => Number.isFinite(value) && value > 0);

const requested = process.argv[2] ? process.argv[2].split(',') : null;
const instruments = catalog.list()
  .filter(instrument => !requested || requested.includes(instrument.symbol))
  .filter(instrument => repository.get(instrument.symbol));
if (!instruments.length) throw new Error('没有可用行情缓存，请先同步');

const inputs = new Map(instruments.map(instrument =>
  [instrument.symbol, resolveBacktestInput(repository.get(instrument.symbol))]));
const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const money = v => v.toFixed(0).padStart(7);

const out = {};
for (const [key, window] of Object.entries(WINDOWS)) {
  console.log(`=== ${window.label}（${window.from} ~ ${window.to}）===`);
  out[key] = {};
  for (const [name, strategy] of STRATEGIES) {
    const rows = [];
    for (const instrument of instruments) {
      for (const capital of CAPITALS) {
        const result = runBacktest(inputs.get(instrument.symbol), {
          strategy, capital, from: window.from, to: window.to,
        });
        const s = result.summary;
        rows.push({
          symbol: instrument.symbol, name: instrument.name, capital,
          net: s.liquidationNet, returnPct: s.liquidationNet / s.capital * 100,
          maxDDPct: s.maxDDPct, trades: result.trades.length,
          closedCycles: s.closedCycles, profitableCycles: s.profitableCycles,
          lossCycles: s.lossCycles, meanExposure: s.meanExposure,
        });
      }
    }
    out[key][name] = rows;
    const capital = rows.reduce((sum, r) => sum + r.capital, 0);
    const net = rows.reduce((sum, r) => sum + r.net, 0);
    console.log(`  ${name.padEnd(4)} 合计净额 ${money(net)}  收益率 ${pct(net / capital * 100).padStart(8)}  ` +
      `最差回撤 ${Math.max(...rows.map(r => r.maxDDPct)).toFixed(2)}%  ` +
      `成交 ${String(rows.reduce((sum, r) => sum + r.trades, 0)).padStart(3)}  ` +
      `盈利 ${rows.filter(r => r.net > 0).length}/${rows.length}`);
  }
  console.log();
}

// 逐组合对照：窗口方案与基线。
console.log('=== 窗口方案 vs 基线（逐证券 × 情景）===');
const worse = { y2025: 0, y2026: 0, both: 0 };
const ddWorse = { y2025: 0, y2026: 0, both: 0 };
for (const key of Object.keys(WINDOWS)) {
  const base = out[key]['基线'], cand = out[key]['窗口'];
  console.log(`--- ${WINDOWS[key].label} ---`);
  for (let i = 0; i < cand.length; i++) {
    const delta = cand[i].net - base[i].net;
    const dd = cand[i].maxDDPct - base[i].maxDDPct;
    if (delta < -1e-6) worse[key]++;
    if (dd > 1e-6) ddWorse[key]++;
    console.log(`  ${cand[i].symbol} ${cand[i].name} p${cand[i].capital}: ` +
      `净额 ${base[i].net.toFixed(0)} -> ${cand[i].net.toFixed(0)} (${delta >= 0 ? '+' : ''}${delta.toFixed(0)}) ` +
      `${delta >= -1e-6 ? 'ok' : '变差'} | 回撤 ${base[i].maxDDPct.toFixed(2)}% -> ${cand[i].maxDDPct.toFixed(2)}% | ` +
      `成交 ${base[i].trades} -> ${cand[i].trades}`);
  }
  console.log(`  收益变差 ${worse[key]}/${cand.length}，回撤恶化 ${ddWorse[key]}/${cand.length}`);
}

// 逐证券汇总：策略在每只标的上是否盈利。
console.log();
console.log('=== 逐证券汇总（两年合并，窗口方案）===');
for (const instrument of instruments) {
  const rows = out.both['窗口'].filter(r => r.symbol === instrument.symbol);
  const baseRows = out.both['基线'].filter(r => r.symbol === instrument.symbol);
  const net = rows.reduce((sum, r) => sum + r.net, 0);
  const baseNet = baseRows.reduce((sum, r) => sum + r.net, 0);
  const capital = rows.reduce((sum, r) => sum + r.capital, 0);
  console.log(`  ${instrument.symbol} ${instrument.name}: 窗口 ${money(net)} (${pct(net / capital * 100)})  ` +
    `基线 ${money(baseNet)} (${pct(baseNet / capital * 100)})  ` +
    `最差回撤 ${Math.max(...rows.map(r => r.maxDDPct)).toFixed(2)}%  成交 ${rows.reduce((s, r) => s + r.trades, 0)}`);
}

// 区间涨跌与持仓特征：判断策略盈亏来自标的方向还是策略本身。
console.log();
console.log('=== 区间涨跌与持仓特征（买入持有基准）===');
for (const instrument of instruments) {
  const market = repository.get(instrument.symbol);
  for (const [key, window] of Object.entries(WINDOWS)) {
    const days = market.days.filter(day => day.date >= window.from && day.date <= window.to);
    if (!days.length) continue;
    const change = (days.at(-1).close / days[0].close - 1) * 100;
    const pick = name => out[key][name].filter(row => row.symbol === instrument.symbol);
    const total = (rows, field) => rows.reduce((sum, row) => sum + row[field], 0);
    const rate = rows => pct(total(rows, 'net') / total(rows, 'capital') * 100).padStart(8);
    const base = pick('基线'), win = pick('窗口');
    console.log(`  ${instrument.symbol} ${instrument.name} ${WINDOWS[key].label.padEnd(6)}: ` +
      `区间涨跌 ${pct(change).padStart(8)}  基线 ${rate(base)}  窗口 ${rate(win)}  ` +
      `基线周期 ${total(base, 'profitableCycles')}/${total(base, 'closedCycles')} 盈利  ` +
      `平均投入 ${(total(base, 'meanExposure') / base.length).toFixed(0)} 元` +
      `（占本金 ${(total(base, 'meanExposure') / total(base, 'capital') * 100).toFixed(1)}%）`);
  }
}

const target = process.env.TRADELAB_REPORT ?? '/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/new-symbols.json';
fs.writeFileSync(target, JSON.stringify(out, null, 1));
console.log();
console.log('saved ' + target);
