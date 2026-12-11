// 机制延伸：既然「信号用昨日信息 + 下单等开盘波动消化」是收益来源，
// 那这两个维度应该可以独立参数化，而不是被 slots+delay 的组合偶然绑定。
// 检验三件事：
// 1) 第一窗口是否应该固定用参考价（slot=0），第二窗口用 09:30 收盘（slot=1）
// 2) 下单延迟能否超过 2（10:30 之后还有没有空间）
// 3) 挂单存活时长 betaRestBars 在新时点下是否需要重新匹配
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

function agg(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    const r = evaluate(strategy, symbol, profileId, window);
    rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades, fees: r.fees });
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

function check(strategy) {
  const r = {};
  for (const [k, w] of Object.entries(WINDOWS)) r[k] = agg(strategy, w);
  const base = {};
  for (const [k, w] of Object.entries(WINDOWS)) base[k] = agg(baseStrategy, w);
  let worse = 0, ddWorse = 0;
  for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
    if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) worse++;
    if (r[k].rows[i].maxDDPct > base[k].rows[i].maxDDPct + 1e-6) ddWorse++;
  }
  return {
    ...r, worse, ddWorse,
    d25: r.y2025.net - base.y2025.net,
    d26: r.y2026.net - base.y2026.net,
    dBoth: r.both.net - base.both.net,
    bothBetter: r.y2025.net > base.y2025.net && r.y2026.net > base.y2026.net,
  };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = agg(baseStrategy, w);
console.log('基线  合并 ' + base.both.net.toFixed(0) + '  回撤 ' + base.both.worstDDPct.toFixed(2) + '%  成交 ' + base.both.trades);
console.log();

const fmt = r => `  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
  `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
  `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  最差 ${r.both.minNet.toFixed(0).padStart(6)}  ` +
  `变差 ${r.worse}/8  回撤恶化 ${r.ddWorse}/8  ${r.bothBetter ? '★双向' : ''}`;

console.log('=== 一、信号组合：固定下单延迟 2，比较第一/第二窗口的信号来源 ===');
console.log('（第一窗口实际落在 10:30，第二窗口落在 11:00；slot 决定信号取哪根 K 线）');
console.log();
const SIGNAL_COMBOS = [
  [[0, 0], '两窗口都用参考价'],
  [[0, 1], '参考价 + 09:30 收盘'],
  [[0, 2], '参考价 + 10:00 收盘'],
  [[0, 3], '参考价 + 10:30 收盘'],
  [[1, 1], '两窗口都用 09:30 收盘'],
  [[1, 2], '09:30 + 10:00 收盘'],
];
for (const [slots, note] of SIGNAL_COMBOS) {
  try {
    const r = check(variant({ rules: { betaSlots: slots }, execution: { delay: 2 } }));
    console.log(`  slots [${slots}] ${note}`.padEnd(38));
    console.log(fmt(r));
  } catch (e) {
    console.log(`  slots [${slots}] ${note}  出错: ${e.message.slice(0, 40)}`);
  }
}
console.log();

console.log('=== 二、挂单存活时长 betaRestBars（窗口 slots[0,1] delay 2）===');
console.log('（基线 restBars=4 是按旧时点调的；新时点下单更晚，存活时长决定能挂多久）');
console.log();
for (const rest of [0, 1, 2, 3, 4, 5, 6]) {
  const r = check(variant({ rules: { betaSlots: [0, 1], betaRestBars: rest }, execution: { delay: 2 } }));
  console.log(`  restBars ${rest}${rest === 4 ? ' ← 基线值' : ''}`.padEnd(38));
  console.log(fmt(r));
}
console.log();

console.log('=== 三、restIntrabar 开关（基线 true）===');
for (const intrabar of [true, false]) {
  const r = check(variant({ rules: { betaSlots: [0, 1], betaRestIntrabar: intrabar }, execution: { delay: 2 } }));
  console.log(`  restIntrabar ${String(intrabar).padEnd(5)}${intrabar ? ' ← 基线值' : ''}`.padEnd(38));
  console.log(fmt(r));
}
console.log();

console.log('=== 四、窗口数：三窗口能否比两窗口更好 ===');
for (const slots of [[0, 1], [0, 1, 2], [0, 1, 3], [0, 1, 4], [0, 1, 5]]) {
  const r = check(variant({ rules: { betaSlots: slots }, execution: { delay: 2 } }));
  const eff = slots.map(s => s + 2).filter(s => s < 8);
  console.log(`  slots [${slots}] → ${eff.map(i => BAR[i]).join('+')}`.padEnd(38));
  console.log(fmt(r));
}
console.log();

console.log('=== 五、最优组合的成交质量与费用 ===');
const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const inputs = new Map();
const inputFor = symbol => {
  if (!inputs.has(symbol)) inputs.set(symbol, toBacktestInput(repository.get(symbol)));
  return inputs.get(symbol);
};
const CONFIGS = [
  ['基线 slots[0,3]d1 rest4', baseStrategy],
  ['候选 slots[0,1]d2 rest4', variant({ rules: { betaSlots: [0, 1] }, execution: { delay: 2 } })],
  ['候选 slots[0,1]d2 rest3', variant({ rules: { betaSlots: [0, 1], betaRestBars: 3 }, execution: { delay: 2 } })],
  ['候选 slots[0,1]d2 rest5', variant({ rules: { betaSlots: [0, 1], betaRestBars: 5 }, execution: { delay: 2 } })],
];
for (const [name, strategy] of CONFIGS) {
  let buys = 0, planned = 0, expired = 0, give = 0, gap = 0, sells = 0;
  for (const symbol of SYMBOLS) {
    const input = inputFor(symbol);
    for (const profileId of PROFILES) {
      const result = runBacktest(input, { strategy, profileId, from: WINDOWS.both.from, to: WINDOWS.both.to });
      planned += result.orders.filter(o => o.side === 'buy').length;
      expired += result.blocks.filter(b => b.reason === 'limit_or_liquidity').length;
      for (const t of result.trades) {
        if (t.side === 'sell') { sells++; continue; }
        buys++;
        if (t.limit) give += t.limit - t.price;
        if (t.signalAt) {
          const barOf = s => BAR.findIndex(b => s.slice(11, 16) === b);
          const d = barOf(t.stamp) - barOf(t.signalAt);
          if (d >= 0) gap += d;
        }
      }
    }
  }
  const r = agg(strategy, WINDOWS.both);
  console.log(`  ${name.padEnd(26)} 买入 ${String(buys).padStart(3)} 卖出 ${String(sells).padStart(3)}  规划 ${String(planned).padStart(4)}  ` +
    `过期 ${String(expired).padStart(4)}  成交率 ${(buys / planned * 100).toFixed(1)}%  让利 ${(give / buys).toFixed(3)} 元/股  ` +
    `信号→成交 ${(gap / buys).toFixed(2)} 根  费用 ${r.fees.toFixed(0)}`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/mechanism.json', JSON.stringify({
  baseline: { net: base.both.net, worstDDPct: base.both.worstDDPct, trades: base.both.trades },
  candidate: { slots: [0, 1], delay: 2, restBars: 4 },
}, null, 1));
console.log();
console.log('saved mechanism.json');
