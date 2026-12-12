// 数量交收与收益成本分开。按日期解锁，普通卖出先进先出，指定批次仅扣尾批。
export function createSettlement() {
  let batches = [];
  let today = '';
  function advance(date) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || date < today) throw new Error('交收日期无效或倒退');
    today = date;
  }
  function available() {
    return batches.reduce((sum, lot) => sum + (lot.date < today ? lot.qty : 0), 0);
  }
  function buy(date, qty) {
    advance(date);
    batches.push({ date, qty });
  }
  function sell(qty, lastOnly) {
    if (qty > available() || (lastOnly && (batches.at(-1).date >= today || qty > batches.at(-1).qty))) {
      throw new Error('T+1 可卖数量不足');
    }
    const consumed = [];
    while (qty > 0) {
      const lot = lastOnly ? batches.at(-1) : batches[0];
      const take = Math.min(qty, lot.qty);
      consumed.push({ date: lot.date, qty: take });
      lot.qty -= take;
      qty -= take;
      if (!lot.qty) lastOnly ? batches.pop() : batches.shift();
    }
    return consumed;
  }
  function split(ratio, round) {
    let previous = 0, total = 0;
    const next = batches.map(lot => {
      total += lot.qty;
      const now = round(total * ratio);
      const qty = now - previous;
      previous = now;
      if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('拆分后批次数量无效');
      return { ...lot, qty };
    });
    batches = next;
    return { shares: previous, last: next.at(-1).qty };
  }
  return { advance, available, buy, sell, split };
}
