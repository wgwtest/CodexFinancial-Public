// 仅供旧签名校验。旧价格序列混入了激活条件和超限卖出意图。
// 先对新口径验证每个窗口的有效委托，再按历史口径核对旧哈希。
import assert from 'node:assert/strict';

export function verifyPriceBaseline(result) {
  const rows = new Map(result.priceWindows.map(row => [row.time, row]));
  const legacy = [];
  let pending;
  for (const window of result.decisionTrace.windows) {
    const expected = { time: window.time };
    const original = { time: window.time };
    for (const e of result.events.slice(window.firstEvent, window.endEvent)) {
      if (e.type === 'submitted' && e.orderType === 'limit') {
        if (e.side === 'buy') pending = e;
        else expected.sell = e.limit;
      }
      if (e.type === 'cancelled' && e.orderId === pending?.orderId) pending = null;
      if (e.type === 'threshold') original[e.key] = e.target;
      if (e.type === 'blocked' && e.reason === 'daily_price_limit') {
        assert.ok(e.limit < e.lower || e.limit > e.upper);
        assert.ok(!result.orders.some(o => o.orderId === e.orderId));
        original[e.entryKind ?? e.side] = e.limit;
      }
    }
    if (pending) {
      expected[pending.entryKind] = pending.limit;
      if (result.events.slice(window.firstEvent, window.endEvent).some(e =>
        ['expired', 'filled'].includes(e.type) && e.orderId === pending.orderId)) pending = null;
    }
    assert.deepEqual(rows.get(window.time), Object.keys(expected).length > 1 ? expected : undefined);
    rows.delete(window.time);
    Object.assign(original, expected);
    if (Object.keys(original).length > 1) legacy.push(original);
  }
  assert.equal(rows.size, 0);
  return legacy;
}
