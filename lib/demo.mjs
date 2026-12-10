import { cents } from '../strategy/pricing.mjs';
import { scores, sign } from './data.mjs';

export const demoSource = '合成示例行情';
const frames = {};
const dates = Array.from({ length: 210 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i)))
  .filter(date => date.getUTCDay() > 0 && date.getUTCDay() < 6)
  .map(date => date.toISOString().slice(0, 10));
const slots = [
  [570, 600], [600, 630], [630, 660], [660, 690],
  [780, 810], [810, 840], [840, 870], [870, 900],
];
const clock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const merge = bars => ({
  stamp: bars.at(-1).stamp,
  o: bars[0].o,
  h: Math.max(...bars.map(bar => bar.h)),
  l: Math.min(...bars.map(bar => bar.l)),
  c: bars.at(-1).c,
  v: bars.reduce((total, bar) => total + bar.v, 0),
});

export const demoDays = dates.map((date, index) => {
  const center = 17 - .025 * index + 1.15 * Math.sin(index * .125);
  const b = slots.map(([from, to], slot) => {
    const fine = Array.from({ length: (to - from) / 5 }, (_, i) => {
      const minute = from + 5 * (i + 1);
      const indexWithinDay = slot * 6 + i;
      const impulse = index % 11 === 6 ? -.9 * Math.sin(Math.PI * indexWithinDay / 47) : 0;
      const o = cents(center + impulse + .27 * Math.sin(index * .91 + indexWithinDay / 11));
      const c = cents(o + .035 * Math.cos(index + indexWithinDay));
      return {
        stamp: date + ' ' + clock(minute) + ':00',
        o, c, h: cents(Math.max(o, c) + .055), l: cents(Math.min(o, c) - .055),
        v: 80000 + (indexWithinDay * 7919 + index * 1061) % 75000,
      };
    });
    return { ...merge(fine), fine };
  });
  return { date, b, open: b[0].o, close: b.at(-1).c, reference: b[0].o, atrBefore: .56 };
});
for (const [index, day] of demoDays.entries()) {
  day.reference = demoDays[index - 1]?.close ?? day.open;
  if (index) {
    const previous = demoDays.slice(Math.max(0, index - 14), index);
    const trueRanges = previous.map(d => Math.max(...d.b.map(bar => bar.h), d.reference) -
      Math.min(...d.b.map(bar => bar.l), d.reference));
    day.atrBefore = trueRanges.reduce((sum, range) => sum + range, 0) / previous.length;
  }
}

const candles = bars => bars.map(({ stamp, o, h, l, c, v }) => ({
  time: stamp, open: o, high: h, low: l, close: c, volume: v,
}));
frames['30m'] = candles(demoDays.flatMap(d => d.b));
frames['1h'] = candles(demoDays.flatMap(d => [0, 2, 4, 6].map(i => merge(d.b.slice(i, i + 2)))));
frames['1d'] = candles(demoDays.map(d => merge(d.b)));

export const snapshotDate = dates.at(-1);
export const demoQuote = (() => {
  const { time, open, high, low, close } = frames['1d'].at(-1);
  return { price: close, change: 100 * (close / frames['1d'].at(-2).close - 1), open, high, low, asOf: time, source: demoSource, live: false };
})();

export function demoCandles(frame, from, until) {
  const rows = frames[frame].filter(r => r.time >= (from ?? '') && r.time.slice(0, 10) <= until);
  const index = (symbol, name, start, offset) => {
    const values = frames[frame].map((r, i) => ({
      time: r.time, close: cents(start + 34 * Math.sin(i / (13 + offset)) + Math.cos(i / 4 + offset) * 6 - i / 15),
    })).filter(r => r.time >= (from ?? '') && r.time.slice(0, 10) <= until);
    return { symbol, name, unit: '点', source: demoSource, rows: values, asOf: values.at(-1)?.time ?? null };
  };
  return {
    timeframe: frame, until, rows, source: demoSource, clock: 'Asia/Shanghai', live: false,
    priceAdjustment: 'unadjusted', asOf: rows.at(-1)?.time ?? null,
    benchmark: index('DEMO-MARKET', '合成大盘指数', 3600, 0),
    sector: index('DEMO-SECTOR', '合成板块指数', 1200, 9),
  };
}

export const schedule = [['09:30', '10:30'], ['10:30', '11:30'], ['11:00', '13:30'], ['14:00', '15:00'], ['14:30', '次交易日10:00']];
const methods = [
  ['zero', '不变价基线', (price) => price],
  ['momentum', '最近半小时动量', (price, prior) => price + (price - prior)],
  ['mean-reversion', '前收盘均值回归', (price, prior, reference) => price + .25 * (reference - price)],
];
export const demoModels = methods.map(([id, name, predict]) => ({
  id, name, available: true, note: '合成行情上的可复现示例',
  rows: demoDays.slice(1).flatMap((day, index) => schedule.flatMap(([start, end], k) => {
    const previous = demoDays[index];
    const preceding = day.b.filter(bar => bar.stamp.slice(11, 16) <= start);
    const baseline = preceding.at(-1)?.c ?? day.open;
    const prior = preceding.at(-2)?.c ?? (preceding.length ? day.open : previous.close);
    const targetDay = k === 4 ? demoDays[index + 2] : day;
    const result = targetDay?.b.find(bar => bar.stamp.slice(11, 16) === (k === 4 ? '10:00' : end));
    if (!result) return [];
    const point = cents(predict(baseline, prior, previous.close));
    const row = {
      id: id + '-' + day.date + '-' + start, method: id, methodName: name,
      origin: day.date + ' ' + start + ':00', target: result.stamp,
      issued: null, baseline, point, low: null, high: null, direction: sign(point, baseline),
      actual: result.c, cohort: 'replay', source: demoSource, basis: [name], intervalType: '未提供',
    };
    return [{ ...row, ...scores(row) }];
  })),
}));
