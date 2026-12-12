// 对账只报告差异，不用对照数据修改主数据或撮合价格。
import { toBacktestInput } from './adapters/backtest-input.mjs';
import { validDate } from './contracts/instrument-catalog.mjs';
import { digest } from '../shared/digest.mjs';

const fields = ['open', 'high', 'low', 'close'];

function compare(market, reference) {
  const { schema, source, adjustment, symbol, from, to, rows } = reference;
  if (schema !== 'DailyReference/v1' || symbol !== market.symbol || adjustment !== 'unadjusted' ||
      typeof source !== 'string' || !source.trim() || source.trim().toLowerCase() === 'baostock' ||
      !validDate(from) || !validDate(to) || from > to || from < market.firstDate || to > market.snapshotDate ||
      !Array.isArray(rows) || !rows.length) throw new Error('对照源、区间、证券代码或复权口径无效');
  const lookup = new Map();
  for (const row of rows) {
    if (!validDate(row.date) || row.date < from || row.date > to || lookup.has(row.date) ||
        fields.some(k => !Number.isFinite(row[k]) || row[k] <= 0) ||
        row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close) ||
        (row.volume !== undefined && (!Number.isSafeInteger(row.volume) || row.volume < 0))) {
      throw new Error('对照源记录无效或重复 ' + row.date);
    }
    lookup.set(row.date, row);
  }
  const differences = [];
  let matched = 0, volumes = 0;
  for (const day of market.days) {
    const { date } = day;
    if (date < from || date > to) continue;
    const other = lookup.get(date);
    if (!other) { differences.push({ date, issue: 'missingReference' }); continue; }
    lookup.delete(date);
    matched++;
    const keys = [...fields];
    if (other.volume !== undefined) { volumes++; keys.push('volume'); }
    for (const key of keys) {
      if (day[key] !== other[key]) differences.push({ date, field: key, primary: day[key], reference: other[key] });
    }
  }
  for (const date of lookup.keys()) differences.push({ date, issue: 'missingPrimary' });
  if (!matched) throw new Error('对照源无重叠交易日');
  return { source, from, to, hash: digest(reference), matched, volumes, differences };
}

export function auditMarket(market, reference) {
  const input = toBacktestInput(market);
  const { quality, rangeDifferences } = input;
  const cross = reference === undefined ? null : compare(market, reference);
  const counts = {
    ranges: rangeDifferences.length, volumes: quality.volumeDifferences.length,
    missingBenchmark: quality.missingBenchmark.length, external: cross?.differences.length ?? null,
  };
  return { symbol: market.symbol, from: market.firstDate, to: market.snapshotDate, sessions: input.days.length,
    inputHash: digest(input.days), counts, riskFlagsAvailable: quality.riskFlagsAvailable,
    strictPass: !!cross && cross.from === market.firstDate && cross.to === market.snapshotDate &&
      quality.riskFlagsAvailable && Object.values(counts).every(n => n === 0),
    rangeDifferences, volumeDifferences: quality.volumeDifferences, missingBenchmark: quality.missingBenchmark, cross };
}
