const cents = value => Math.round(value * 100) / 100;
import { scores, sign } from './data.mjs';

export const schedule = [['09:30', '10:30'], ['10:30', '11:30'], ['11:00', '13:30'], ['14:00', '15:00'], ['14:30', '次交易日10:00']];
const methods = [
  ['zero', '不变价基线', (price) => price],
  ['momentum', '最近半小时动量', (price, prior) => price + (price - prior)],
  ['mean-reversion', '前收盘均值回归', (price, prior, reference) => price + .25 * (reference - price)],
];
export const modelMetadata = methods.map(([id, name]) => ({ id, name }));

export const buildModels = (days, source) => methods.map(([id, name, predict]) => ({
  id, name, available: true, note: source + ' · 可复现基线',
  rows: days.slice(1).flatMap((day, index) => schedule.flatMap(([start, end], k) => {
    const previous = days[index];
    if (day.b.length !== 8 || previous.b.length !== 8) return [];
    const preceding = day.b.filter(bar => bar.stamp.slice(11, 16) <= start);
    const baseline = preceding.at(-1)?.c ?? day.open;
    const prior = preceding.at(-2)?.c ?? (preceding.length ? day.open : previous.close);
    const targetDay = k === 4 ? days[index + 2] : day;
    const result = targetDay?.b.find(bar => bar.stamp.slice(11, 16) === (k === 4 ? '10:00' : end));
    if (!result) return [];
    const point = cents(predict(baseline, prior, previous.close));
    const row = {
      id: id + '-' + day.date + '-' + start, method: id, methodName: name,
      origin: day.date + ' ' + start + ':00', target: result.stamp,
      issued: null, baseline, point, low: null, high: null, direction: sign(point, baseline),
      actual: result.c, cohort: 'replay', source, basis: [name], intervalType: '未提供',
    };
    return [{ ...row, ...scores(row) }];
  })),
}));
