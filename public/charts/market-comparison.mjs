// 对照窗口计算：把股票、大盘与板块指数对齐到同一参考时刻。
// 纯函数，不持有状态，也不访问接口。
const change = (value, base) => (value / base - 1) * 100;

function correlation(a, b) {
  if (a.length < 2) return null;
  const am = a.reduce((s, x) => s + x, 0) / a.length, bm = b.reduce((s, x) => s + x, 0) / b.length;
  let cov = 0, av = 0, bv = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - am, y = b[i] - bm;
    cov += x * y; av += x * x; bv += y * y;
  }
  return av > 0 && bv > 0 ? cov / Math.sqrt(av * bv) : null;
}

/** 比较相同已完成 K 线区间上的涨跌幅，而不是价格水平的相关性。 */
export function comparisonWindow(stock, market, sector) {
  const m = new Map(market.map(r => [r.time, r.value])), s = new Map(sector.map(r => [r.time, r.value]));
  const aligned = stock.filter(r => r.close > 0 && m.get(r.time) > 0 && s.get(r.time) > 0);
  // 共同参考点只用于缩放，不作为丢弃更早 K 线的许可。
  // 区间内缺少板块数据时保留已有走势。
  const reference = aligned[0] ?? stock.find(r => r.close > 0 && (m.get(r.time) > 0 || s.get(r.time) > 0)) ?? stock.find(r => r.close > 0);
  const referenceTime = reference?.time ?? null, start = aligned[0]?.time ?? null;
  const base = reference ? { stock: reference.close, market: m.get(referenceTime) ?? null, sector: s.get(referenceTime) ?? null } : null;
  const stockRows = base ? stock.map(r => ({ time: r.time, value: change(r.close, base.stock) })) : [];
  const normalize = (series, anchor) => anchor > 0 ? series.filter(r => r.value > 0).map(r => ({ time: r.time, value: change(r.value, anchor) })) : [];
  const marketRows = normalize(market, base?.market), sectorRows = normalize(sector, base?.sector);
  const rows = aligned.map(r => ({ time: r.time, stock: change(r.close, base.stock), market: change(m.get(r.time), base.market), sector: change(s.get(r.time), base.sector) }));
  const sr = [], mr = [], br = [];
  for (let i = 1; i < aligned.length; i++) {
    const a = aligned[i - 1], b = aligned[i];
    sr.push(b.close / a.close - 1); mr.push(m.get(b.time) / m.get(a.time) - 1); br.push(s.get(b.time) / s.get(a.time) - 1);
  }
  return { start, referenceTime, base, rows, stockRows, marketRows, sectorRows, intervals: sr.length, marketCorrelation: correlation(sr, mr), sectorCorrelation: correlation(sr, br) };
}
