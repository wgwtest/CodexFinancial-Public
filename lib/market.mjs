import fs from 'node:fs';
import path from 'node:path';
import { demoCandles, demoQuote, demoDays } from './demo.mjs';

export const instruments = [
  { symbol: '002368.SZ', name: '太极股份', ticker: 'sz.002368' },
  { symbol: '002415.SZ', name: '海康威视', ticker: 'sz.002415' },
];
const demo = {
  symbol: 'DEMO', name: '合成演示', firstDate: demoDays[0].date,
  snapshotDate: demoDays.at(-1).date, quote: demoQuote, candles: demoCandles,
  days: demoDays, synthetic: true,
};
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
const marketSource = 'BaoStock 历史行情';
const barTimes = ['10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];

function row(time, raw) {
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

export function normalizeMarket(instrument, payload) {
  if (payload.symbol !== instrument.symbol || payload.source !== 'BaoStock' || payload.adjustment !== 'unadjusted') {
    throw new Error('行情文件的证券、来源或复权口径不符');
  }
  const daily = payload.daily
    .filter(raw => raw[8] === '1')
    .map(([date, ticker, o, h, l, c, reference, v]) => {
      if (!dateFormat.test(date) || ticker !== instrument.ticker || !(+reference > 0)) throw new Error('日线日期、代码或昨收无效');
      return { ...row(date + ' 15:00:00', [o, h, l, c, v]), reference: +reference };
    });
  if (!daily.length || daily.some((bar, i) => i > 0 && bar.time <= daily[i - 1].time)) {
    throw new Error('日线为空或时间未严格递增');
  }
  const minute = new Map(payload.intraday.map(([date, stamp, ticker, ...values]) => {
    if (!dateFormat.test(date) || ticker !== instrument.ticker || !stamp.startsWith(date.replaceAll('-', ''))) {
      throw new Error('分钟线日期或代码无效');
    }
    const time = date + ' ' + stamp.slice(8, 10) + ':' + stamp.slice(10, 12) + ':00';
    return [time, row(time, values)];
  }));
  if (minute.size !== payload.intraday.length) throw new Error('分钟线存在重复时间');
  const days = daily.map(day => {
    const date = day.time.slice(0, 10);
    const bars = barTimes.map(end => minute.get(date + ' ' + end + ':00'));
    return { date, open: day.open, close: day.close, reference: day.reference,
      high: day.high, low: day.low,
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
    if (!dateFormat.test(date) || !(+value > 0)) throw new Error('指数日期或点位无效');
    return { time: date + ' 15:00:00', value: +value };
  });
  return {
    ...instrument, quote, snapshotDate, firstDate, days, synthetic: false,
    requestedFrom: payload.requestedFrom ?? firstDate, actions: payload.actions, benchmarkRows: orderedBenchmark,
    candles(frame, from, until) {
      const rows = frames[frame].filter(r => r.time >= (from ?? '') && r.time.slice(0, 10) <= until);
      const times = new Set(rows.map(r => r.time));
      const indexRows = frame === '1d' ? orderedBenchmark.filter(r => times.has(r.time)) : [];
      return {
        timeframe: frame, until, rows, source: marketSource, clock: 'Asia/Shanghai', live: false,
        priceAdjustment: 'unadjusted', asOf: rows.at(-1)?.time ?? null, sector: null,
        benchmark: indexRows.length ? { symbol: '000001.SH', name: '上证指数', unit: '点', source: marketSource, rows: indexRows } : null,
      };
    },
  };
}

export function marketCatalog(directory) {
  const marketFile = symbol => path.join(directory, symbol + '.json');
  const cache = new Map();
  return {
    list() {
      return [...instruments.map(({ symbol, name }) => ({ symbol, name, available: fs.existsSync(marketFile(symbol)) })),
        { symbol: demo.symbol, name: demo.name, available: true }];
    },
    get(symbol) {
      if (symbol === 'DEMO') return demo;
      const instrument = instruments.find(item => item.symbol === symbol);
      if (!instrument) return null;
      const file = marketFile(symbol);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) return null;
      const previous = cache.get(symbol);
      if (previous?.mtime === stat.mtimeMs && previous.size === stat.size) return previous.market;
      const market = normalizeMarket(instrument, JSON.parse(fs.readFileSync(file, 'utf8')));
      cache.set(symbol, { mtime: stat.mtimeMs, size: stat.size, market });
      return market;
    },
  };
}
