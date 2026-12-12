// 新方案可行性验证：固定下单时点 vs 自适应时点。
// 机制已确认「等开盘波动消化后再挂单」是收益来源。固定 delay=2 等于固定等 1 小时，
// 但高波动日可能需要等更久、低波动日可以更早。框架目前只能声明固定窗口，
// 无法按当日波动调整——这是一个真实的能力缺口。
// 这里先验证缺口是否值得补：按 ATR 分组，看每组的实际收益与最优时点是否不同。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../../market/adapters/backtest-input.mjs';
import { runBacktest } from '../../application/backtest-service.mjs';
import { marketDirectory } from '../../storage/paths.mjs';
import fs from 'node:fs';

const BAR = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });

const inputs = new Map();
const inputFor = symbol => {
  if (!inputs.has(symbol)) inputs.set(symbol, toBacktestInput(repository.get(symbol)));
  return inputs.get(symbol);
};

// 按 ATR/价格 比率分组，统计每组的「开盘波动消化速度」
// 指标：当日开盘后 1 小时（09:30-10:30）的振幅 / 当日全天振幅
// 比值越高，说明开盘阶段波动越大，越应该晚下单
console.log('=== 一、开盘波动消化：按波动率分组 ===');
console.log();
const bucketStats = [];
for (const symbol of SYMBOLS) {
  const input = inputFor(symbol);
  const rows = [];
  for (const day of input.days) {
    if (!day.atrBefore || !(day.atrBefore > 0)) continue;
    if (day.date < '2025-01-02') continue;
    const vol = day.atrBefore / day.reference;
    const b0 = day.b[0], b1 = day.b[1], b2 = day.b[2];
    const morning = Math.max(b0.h, b1.h, b2.h) - Math.min(b0.l, b1.l, b2.l);
    const whole = Math.max(...day.b.map(b => b.h)) - Math.min(...day.b.map(b => b.l));
    if (!(whole > 0)) continue;
    rows.push({ date: day.date, vol, ratio: morning / whole });
  }
  // 按波动率三分位分组
  const sorted = [...rows].sort((a, b) => a.vol - b.vol);
  const third = Math.floor(sorted.length / 3);
  const groups = [
    ['低波动', sorted.slice(0, third)],
    ['中波动', sorted.slice(third, third * 2)],
    ['高波动', sorted.slice(third * 2)],
  ];
  console.log(`${symbol}`);
  for (const [name, set] of groups) {
    const avgVol = set.reduce((s, r) => s + r.vol, 0) / set.length;
    const avgRatio = set.reduce((s, r) => s + r.ratio, 0) / set.length;
    bucketStats.push({ symbol, name, count: set.length, avgVol, avgRatio });
    console.log(`  ${name.padEnd(6)} ${String(set.length).padStart(3)} 日  ATR/价 ${(avgVol * 100).toFixed(2)}%  开盘1小时振幅占全天 ${(avgRatio * 100).toFixed(1)}%`);
  }
}
console.log();

console.log('=== 二、不同下单时点在各波动分组的成交表现 ===');
console.log('（按 ATR/价 三分位分组，统计每个 delay 下的成交率与让利）');
console.log();
const DELAYS = [0, 1, 2, 3, 4];
for (const symbol of SYMBOLS) {
  const input = inputFor(symbol);
  const days = input.days.filter(d => d.date >= '2025-01-02' && d.atrBefore > 0);
  const sorted = [...days].sort((a, b) => a.atrBefore / a.reference - b.atrBefore / b.reference);
  const third = Math.floor(sorted.length / 3);
  const groups = [
    ['低波动', new Set(sorted.slice(0, third).map(d => d.date))],
    ['中波动', new Set(sorted.slice(third, third * 2).map(d => d.date))],
    ['高波动', new Set(sorted.slice(third * 2).map(d => d.date))],
  ];
  console.log(symbol);
  for (const [gname, dateSet] of groups) {
    const line = [];
    for (const delay of DELAYS) {
      const strategy = variant({ rules: { betaSlots: [0, 1] }, execution: { delay } });
      let buys = 0, planned = 0, give = 0;
      for (const profileId of PROFILES) {
        const result = runBacktest(input, { strategy, profileId, from: '2025-01-02', to: '2026-12-09' });
        planned += result.orders.filter(o => o.side === 'buy' && dateSet.has(o.stamp.slice(0, 10))).length;
        for (const t of result.trades) {
          if (t.side !== 'buy' || !dateSet.has(t.stamp.slice(0, 10))) continue;
          buys++;
          if (t.limit) give += t.limit - t.price;
        }
      }
      line.push(`d${delay}: 成交${String(buys).padStart(3)} 率${(planned ? buys / planned * 100 : 0).toFixed(0).padStart(3)}% 让${(buys ? give / buys : 0).toFixed(3)}`);
    }
    console.log(`  ${gname}  ${line.join('  |  ')}`);
  }
}
console.log();

console.log('=== 三、逐日最优时点：波动率能否预测「应该等多久」===');
console.log('（对每个波动分组，比较各 delay 的净收益贡献）');
console.log();
for (const symbol of SYMBOLS) {
  const input = inputFor(symbol);
  const days = input.days.filter(d => d.date >= '2025-01-02' && d.atrBefore > 0);
  const sorted = [...days].sort((a, b) => a.atrBefore / a.reference - b.atrBefore / b.reference);
  const third = Math.floor(sorted.length / 3);
  const groups = [
    ['低波动', new Set(sorted.slice(0, third).map(d => d.date))],
    ['中波动', new Set(sorted.slice(third, third * 2).map(d => d.date))],
    ['高波动', new Set(sorted.slice(third * 2).map(d => d.date))],
  ];
  console.log(symbol);
  for (const [gname, dateSet] of groups) {
    const nets = [];
    for (const delay of DELAYS) {
      const strategy = variant({ rules: { betaSlots: [0, 1] }, execution: { delay } });
      let net = 0;
      for (const profileId of PROFILES) {
        const result = runBacktest(input, { strategy, profileId, from: '2025-01-02', to: '2026-12-09' });
        for (const t of result.trades) {
          if (t.side !== 'sell' || !dateSet.has(t.stamp.slice(0, 10))) continue;
          net += t.net ?? 0;
        }
      }
      nets.push({ delay, net });
    }
    const best = nets.reduce((a, b) => (b.net > a.net ? b : a));
    console.log(`  ${gname}  ` + nets.map(n => `d${n.delay}: ${n.net.toFixed(0).padStart(6)}`).join('  ') +
      `   最优 delay ${best.delay}`);
  }
}
console.log();

console.log('=== 四、开盘跳空与成交质量的关系 ===');
console.log('（检验「等波动消化」的物理含义：开盘价偏离参考价的幅度）');
console.log();
for (const symbol of SYMBOLS) {
  const input = inputFor(symbol);
  let sumGap = 0, n = 0, bigGap = 0, bigGapN = 0;
  for (const day of input.days) {
    if (day.date < '2025-01-02' || !day.b?.length) continue;
    const gap = Math.abs(day.b[0].o / day.reference - 1);
    sumGap += gap; n++;
    if (gap > 0.01) { bigGap += gap; bigGapN++; }
  }
  console.log(`  ${symbol}  平均开盘跳空 ${(sumGap / n * 100).toFixed(3)}%  跳空>1% 的日子 ${bigGapN}/${n} 天（平均 ${(bigGapN ? bigGap / bigGapN * 100 : 0).toFixed(2)}%）`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/adaptive-probe.json',
  JSON.stringify({ bucketStats }, null, 1));
console.log();
console.log('saved adaptive-probe.json');
