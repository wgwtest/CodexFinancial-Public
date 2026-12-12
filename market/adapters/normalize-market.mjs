// 行情标准化：把外部行情载荷转换为 MarketSnapshot/v1。
// 不绑定具体数据源协议，也不依赖策略核心。
import { MARKET_SNAPSHOT_SCHEMA, validDate } from '../contracts/instrument-catalog.mjs';

const marketSource = 'BaoStock 历史行情';
const barTimes = ['10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];

function row(time, raw) {
  if (raw.slice(0, 5).some(value => value == null || String(value).trim() === '')) throw new Error('行情字段为空');
  const [open, high, low, close, volume] = raw.map(Number);
  if (![open, high, low, close, volume].every(Number.isFinite) || low <= 0 ||
      high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) {
    throw new Error('行情数据存在无效 OHLCV');
  }
  return { time, open, high, low, close, volume };
}

function hourly(first, second) {
  return {
    time: second.time, open: first.open, high: Math.max(first.high, second.high),
    low: Math.min(first.low, second.low), close: second.close, volume: first.volume + second.volume,
  };
}

/**
 * 标准化外部行情载荷。
 * @param {object} instrument 证券目录项
 * @param {object} payload 外部数据源返回的原始载荷
 * @param {object} benchmark 基准指数定义
 */
export function normalizeMarket(instrument, payload, benchmark) {
  if (payload.symbol !== instrument.symbol || payload.source !== 'BaoStock' || payload.adjustment !== 'unadjusted') {
    throw new Error('行情文件的证券、来源或复权口径不符');
  }
  if (payload.daily.some(row => !['0', '1'].includes(row[8]))) throw new Error('交易状态缺失或未知');
  const daily = payload.daily
    .filter(raw => raw[8] === '1')
    .map(([date, ticker, o, h, l, c, reference, v, , isST]) => {
      if (isST !== undefined && isST !== '0') throw new Error(date + ' 未支持风险警示或未知证券状态');
      if (!validDate(date) || ticker !== instrument.ticker || !(+reference > 0)) throw new Error('日线日期、代码或昨收无效');
      return { ...row(date + ' 15:00:00', [o, h, l, c, v]), reference: +reference };
    });
  if (!daily.length || daily.some((bar, i) => i > 0 && bar.time <= daily[i - 1].time)) {
    throw new Error('日线为空或时间未严格递增');
  }
  const minute = new Map(payload.intraday.map(([date, stamp, ticker, ...values]) => {
    if (!validDate(date) || ticker !== instrument.ticker || !stamp.startsWith(date.replaceAll('-', ''))) {
      throw new Error('分钟线日期或代码无效');
    }
    const time = date + ' ' + stamp.slice(8, 10) + ':' + stamp.slice(10, 12) + ':00';
    return [time, row(time, values)];
  }));
  if (minute.size !== payload.intraday.length) throw new Error('分钟线存在重复时间');
  const sessions = new Set(daily.map(day => day.time.slice(0, 10)));
  for (const time of minute.keys()) {
    if (!sessions.has(time.slice(0, 10)) || !barTimes.includes(time.slice(11, 16))) {
      throw new Error('分时行情在交易日或窗口以外 ' + time);
    }
  }
  const days = daily.map(day => {
    const date = day.time.slice(0, 10);
    const bars = barTimes.map(end => minute.get(date + ' ' + end + ':00'));
    return { date, open: day.open, close: day.close, reference: day.reference,
      high: day.high, low: day.low, volume: day.volume,
      b: bars.filter(Boolean).map(bar => ({ stamp: bar.time, o: bar.open, h: bar.high, l: bar.low, c: bar.close, v: bar.volume })), bars };
  });
  const frames = {
    '1d': daily, '30m': days.flatMap(day => day.bars.filter(Boolean)),
    '1h': days.flatMap(day => [0, 2, 4, 6].flatMap(i => day.bars[i] && day.bars[i + 1] ? [hourly(day.bars[i], day.bars[i + 1])] : [])),
  };
  const last = daily.at(-1);
  const snapshotDate = last.time.slice(0, 10);
  const firstDate = daily[0].time.slice(0, 10);
  const quote = {
    price: last.close, asOf: last.time, open: last.open, low: last.low, high: last.high,
    change: 100 * (last.close / last.reference - 1), source: marketSource, live: false,
  };
  const orderedBenchmark = (payload.benchmark ?? []).map(([date, value]) => {
    if (!validDate(date) || !(+value > 0)) throw new Error('指数日期或点位无效');
    return { time: date + ' 15:00:00', value: +value };
  });
  if (orderedBenchmark.some((row, i) => i && row.time <= orderedBenchmark[i - 1].time)) {
    throw new Error('指数日期重复或乱序');
  }
  return {
    schema: MARKET_SNAPSHOT_SCHEMA,
    riskFlagsAvailable: payload.daily.every(row => row[8] === '0' || row[9] === '0'),
    ...instrument, quote, snapshotDate, firstDate, days, synthetic: false,
    requestedFrom: payload.requestedFrom ?? firstDate, actions: payload.actions, benchmarkRows: orderedBenchmark,
    candles(frame, from, until) {
      const rows = frames[frame].filter(r => r.time >= (from ?? '') && r.time.slice(0, 10) <= until);
      const times = new Set(rows.map(r => r.time));
      const indexRows = frame === '1d' ? orderedBenchmark.filter(r => times.has(r.time)) : [];
      return {
        timeframe: frame, until, rows, source: marketSource, clock: 'Asia/Shanghai', live: false,
        priceAdjustment: 'unadjusted', asOf: rows.at(-1)?.time ?? null, sector: null,
        benchmark: indexRows.length ? { symbol: benchmark.symbol, name: benchmark.name, unit: '点', source: marketSource, rows: indexRows } : null,
      };
    },
  };
}
