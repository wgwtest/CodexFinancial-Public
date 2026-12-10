import { cents } from '../strategy/pricing.mjs';

export const closeTimes = ['10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const positive = value => Number.isFinite(value) && value > 0;

export function completeSession(day) {
  return day.b.length === closeTimes.length && closeTimes.every((time, i) =>
    day.b[i].stamp === day.date + ' ' + time + ':00');
}

export function validateBacktestDays(days) {
  if (!Array.isArray(days) || !days.length) throw new Error('回测输入需要非空的交易日数组');
  let previousDate = '';
  for (const day of days) {
    if (!day || !validDate(day.date) || day.date <= previousDate ||
        ![day.open, day.close, day.reference].every(positive) ||
        !(positive(day.atrBefore) || day.atrBefore === null) || !Array.isArray(day.b) || !completeSession(day)) {
      throw new Error('回测日线或30分钟窗口不完整：' + day?.date);
    }
    for (const bar of day.b) {
      validateBar(bar);
      if (!bar.fine) continue;
      const end = Date.parse(bar.stamp.replace(' ', 'T') + 'Z');
      if (!Array.isArray(bar.fine) || bar.fine.length !== 6 || bar.fine.some((candle, i) =>
        candle.stamp !== new Date(end - (5 - i) * 300000).toISOString().slice(0, 19).replace('T', ' '))) {
        throw new Error('回测五分钟窗口不连续：' + bar.stamp);
      }
      for (const fine of bar.fine) validateBar(fine);
    }
    for (const key of ['dividend', 'splitRatio']) {
      if (day[key] === undefined) continue;
      if (key === 'dividend' ? !Number.isFinite(day[key]) || day[key] < 0 : !positive(day[key])) {
        throw new Error(day.date + ' 的公司行为字段无效：' + key);
      }
    }
    previousDate = day.date;
  }
}

function validateBar(bar) {
  if (![bar.o, bar.c, bar.h, bar.l].every(positive) ||
      !Number.isFinite(bar.v) || bar.v < 0 || bar.h < Math.max(bar.o, bar.c) || bar.l > Math.min(bar.o, bar.c)) {
    throw new Error('回测成交量或 OHLC 无效：' + bar.stamp);
  }
}

// The public data provider supplies both the action details and the unadjusted
// session reference. If they disagree, stop before scoring the strategy.
export function prepareBacktestDays(market) {
  if (!Array.isArray(market.actions)) throw new Error('行情缓存缺少公司行为数据，请重新同步');
  const actions = new Map();
  for (const action of market.actions) {
    if (!validDate(action.date) || !Number.isFinite(action.dividend) || action.dividend < 0 ||
        !positive(action.splitRatio) || actions.has(action.date)) {
      throw new Error('重复或无效的公司行为：' + action.date);
    }
    actions.set(action.date, action);
  }
  const closes = new Map(market.benchmarkRows?.map(row => [row.time.slice(0, 10), row.value]));
  const benchmarkHistory = [];
  let previousClose, atr = null, total = 0;
  const days = market.days.map(({ date, open, close, reference, high, low, b }, i) => {
    const action = actions.get(date);
    const split = action?.splitRatio ?? 1;
    const dividend = action?.dividend ?? 0;
    const expected = previousClose === undefined ? reference : cents((previousClose - dividend) / split);
    if (Math.abs(expected - reference) > .010001) {
      throw new Error(date + ' 的除权参考价未对上，请更新或核对公司行为');
    }
    const atrBefore = atr === null ? null : atr / split;
    const inputs = { date, open, close, reference, b, atrBefore };
    if (dividend) inputs.dividend = dividend;
    if (split !== 1) inputs.splitRatio = split;
    const previousIndex = benchmarkHistory.at(-1);
    if (benchmarkHistory.length >= 16 && benchmarkHistory.slice(-16).every(positive)) {
      inputs.betaContext = { mixed: Object.fromEntries([3, 5, 15].map(n =>
        ['d' + n, previousIndex / benchmarkHistory.at(-1 - n) - 1])) };
    }
    const range = Math.max(high, reference) - Math.min(low, reference);
    if (atrBefore !== null) atr = (13 * atrBefore + range) / 14;
    else {
      total = total / split + range;
      if (i === 13) atr = total / 14;
    }
    benchmarkHistory.push(closes.get(date));
    previousClose = close;
    return inputs;
  });
  validateBacktestDays(days);
  return days;
}
