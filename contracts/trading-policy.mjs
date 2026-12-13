// 普通连续交易日。未建模的特殊状态不能套用主板默认值。
export function tradingPolicy(symbol, day) {
  const { date, reference } = day;
  if (day.tradingStatus !== undefined && day.tradingStatus !== 'normal') {
    throw new Error('未支持的交易状态 ' + day.tradingStatus);
  }
  let board;
  if (symbol === 'DEMO' || symbol === 'user-provided') board = 'assumed-main';
  else if (/^00[0-3]\d{3}\.SZ$/.test(symbol)) board = 'sz-main';
  else if (/^60[0135]\d{3}\.SH$/.test(symbol)) board = 'sh-main';
  else if (/^30[01]\d{3}\.SZ$/.test(symbol)) board = 'chinext';
  else throw new Error('未支持的证券交易规则 ' + symbol);
  if (!Number.isFinite(reference) || reference <= 0) throw new Error('缺少有效参考价');
  const percent = board === 'chinext' && date >= '2020-08-24' ? 20 : 10;
  const base = Math.round(reference * 100);
  const bound = sign => Math.round(base * (100 + sign * percent) / 100) / 100;
  return Object.freeze({ board, percent, upper: bound(1), lower: bound(-1) });
}

export function validQuantity(side, qty, available = 0) {
  if (!Number.isSafeInteger(qty) || qty <= 0) return false;
  return qty % 100 === 0 || (side === 'sell' && qty <= available && qty % 100 === available % 100);
}

export function insideDailyBand(price, policy) {
  return Number.isFinite(price) && price >= policy.lower && price <= policy.upper;
}
