// 解耦实验：实际下单窗口与信号观察长度是两个独立维度，之前被 delay 混在一起。
// 引擎里 schedule 把 (slot + delay) 映射为实际 barIndex，而 planEntry 用 slot 本身
// 决定「信号观察用前几根 K 线」：slot=0 → 用参考价，slot=k → 用第 k-1 根 K 线收盘。
// 因此同一个实际窗口 [2,3] 有多种 (slots, delay) 表达，信号观察长度不同。
// 这里固定实际窗口不变，只改信号观察长度，看收益来自哪一侧。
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
    rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
  };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = agg(baseStrategy, w);
console.log('基线  合并 ' + base.both.net.toFixed(0) + '  回撤 ' + base.both.worstDDPct.toFixed(2) + '%  成交 ' + base.both.trades);
console.log();

console.log('=== 解耦：固定实际窗口 [2,3]，只改信号观察长度 ===');
console.log('（slot=k 表示信号取第 k-1 根 K 线收盘；slot=0 表示信号取当日参考价）');
console.log();
const variants = [
  ['slots [2,3] delay 0', [2, 3], 0, '信号=10:00,10:30 收盘'],
  ['slots [1,2] delay 1', [1, 2], 1, '信号=09:30,10:00 收盘'],
  ['slots [0,1] delay 2', [0, 1], 2, '信号=参考价,09:30 收盘'],
  ['slots [3,4] delay -1', null, -1, '（delay 不能为负，跳过）'],
];
const fixedWindow = [];
for (const [name, slots, delay, note] of variants) {
  if (!slots) continue;
  const strategy = variant({ rules: { betaSlots: slots }, execution: { delay } });
  const r = { name, slots, delay, note };
  for (const [k, w] of Object.entries(WINDOWS)) r[k] = agg(strategy, w);
  r.d25 = r.y2025.net - base.y2025.net;
  r.d26 = r.y2026.net - base.y2026.net;
  r.dBoth = r.both.net - base.both.net;
  let worse = 0, ddWorse = 0;
  for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
    if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) worse++;
    if (r[k].rows[i].maxDDPct > base[k].rows[i].maxDDPct + 1e-6) ddWorse++;
  }
  r.worse = worse; r.ddWorse = ddWorse;
  fixedWindow.push(r);
  console.log(`${name.padEnd(22)} ${note}`);
  console.log(`  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
    `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
    `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  变差 ${worse}/8  回撤恶化 ${ddWorse}/8`);
}
console.log();

console.log('=== 解耦：固定信号观察 slots [0,1]，只改下单延迟 ===');
console.log('（slots [0,1] 表示信号始终取参考价与 09:30 收盘，只改何时下单）');
console.log();
for (const delay of [0, 1, 2, 3, 4, 5]) {
  const strategy = variant({ rules: { betaSlots: [0, 1] }, execution: { delay } });
  const eff = [0, 1].map(s => s + delay).filter(s => s < 8);
  const r = {};
  for (const [k, w] of Object.entries(WINDOWS)) r[k] = agg(strategy, w);
  let worse = 0;
  for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
    if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) worse++;
  }
  console.log(`  delay ${delay} → 实际窗口 [${eff}] = ${eff.map(i => BAR[i]).join('+')}`.padEnd(44) +
    `合并 ${(r.both.net - base.both.net >= 0 ? '+' : '') + (r.both.net - base.both.net).toFixed(0).padStart(6)}  ` +
    `2025 ${(r.y2025.net - base.y2025.net >= 0 ? '+' : '') + (r.y2025.net - base.y2025.net).toFixed(0).padStart(6)}  ` +
    `2026 ${(r.y2026.net - base.y2026.net >= 0 ? '+' : '') + (r.y2026.net - base.y2026.net).toFixed(0).padStart(6)}  ` +
    `回撤 ${r.both.worstDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  变差 ${worse}/8`);
}
console.log();

console.log('=== 解耦：固定下单延迟 delay 2，只改信号观察 slots ===');
console.log('（delay 2 表示下单时点为 slot+2，只改信号取哪根 K 线）');
console.log();
for (const slots of [[0, 1], [1, 2], [2, 3], [0, 2], [1, 3], [0, 3], [1, 4], [2, 4]]) {
  const strategy = variant({ rules: { betaSlots: slots }, execution: { delay: 2 } });
  const eff = slots.map(s => s + 2).filter(s => s < 8);
  const r = {};
  for (const [k, w] of Object.entries(WINDOWS)) r[k] = agg(strategy, w);
  let worse = 0;
  for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
    if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) worse++;
  }
  const note = slots.map(s => s === 0 ? '参考价' : BAR[s - 1]).join(',');
  console.log(`  slots [${slots}] → 窗口 [${eff}] = ${eff.map(i => BAR[i]).join('+')}`.padEnd(46) +
    `信号 ${note}`.padEnd(26) +
    `合并 ${(r.both.net - base.both.net >= 0 ? '+' : '') + (r.both.net - base.both.net).toFixed(0).padStart(6)}  ` +
    `2025 ${(r.y2025.net - base.y2025.net >= 0 ? '+' : '') + (r.y2025.net - base.y2025.net).toFixed(0).padStart(6)}  ` +
    `2026 ${(r.y2026.net - base.y2026.net >= 0 ? '+' : '') + (r.y2026.net - base.y2026.net).toFixed(0).padStart(6)}  ` +
    `回撤 ${r.both.worstDDPct.toFixed(2)}%  变差 ${worse}/8`);
}
console.log();

console.log('=== 机制验证：挂单存活时长与成交价质量 ===');
const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });
const inputs = new Map();
const inputFor = symbol => {
  if (!inputs.has(symbol)) inputs.set(symbol, toBacktestInput(repository.get(symbol)));
  return inputs.get(symbol);
};

const CONFIGS = [
  ['基线 [1,4] slots[0,3]d1', baseStrategy],
  ['候选 slots[0,1]d2', variant({ rules: { betaSlots: [0, 1] }, execution: { delay: 2 } })],
  ['slots[2,3]d0', variant({ rules: { betaSlots: [2, 3] }, execution: { delay: 0 } })],
  ['slots[1,2]d1', variant({ rules: { betaSlots: [1, 2] }, execution: { delay: 1 } })],
];
for (const [name, strategy] of CONFIGS) {
  let n = 0, sumBelow = 0, sumHold = 0, expired = 0, planned = 0;
  for (const symbol of SYMBOLS) {
    const input = inputFor(symbol);
    for (const profileId of PROFILES) {
      const result = runBacktest(input, { strategy, profileId, from: WINDOWS.both.from, to: WINDOWS.both.to });
      for (const t of result.trades) {
        if (t.side !== 'buy') continue;
        n++;
        if (t.limit) sumBelow += t.limit - t.price;
        // 信号到成交的间隔（根数）
        if (t.signalAt && t.stamp) {
          const barOf = s => BAR.findIndex(b => s.slice(11, 16) === b);
          const gap = barOf(t.stamp) - barOf(t.signalAt);
          if (gap >= 0) sumHold += gap;
        }
      }
      // 未成交的限价单（过期）
      expired += result.blocks.filter(b => b.reason === 'limit_or_liquidity').length;
      planned += result.orders.filter(o => o.side === 'buy').length;
    }
  }
  console.log(`  ${name.padEnd(26)} 买入 ${String(n).padStart(3)} 笔  规划 ${String(planned).padStart(4)}  过期未成交 ${String(expired).padStart(4)}` +
    `  成交率 ${(n / planned * 100).toFixed(1)}%  限价让利 ${(sumBelow / n).toFixed(3)} 元/股  信号到成交 ${(sumHold / n).toFixed(2)} 根`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/decouple.json',
  JSON.stringify(fixedWindow.map(r => ({ name: r.name, slots: r.slots, delay: r.delay, d25: r.d25, d26: r.d26, dBoth: r.dBoth, worse: r.worse, ddWorse: r.ddWorse })), null, 1));
console.log();
console.log('saved decouple.json');
