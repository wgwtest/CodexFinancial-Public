import test from 'node:test';
import assert from 'node:assert/strict';
import { indexSellPlans, sellPlanFor, sellPlanStatus } from '../public/state/sell-plan.mjs';
import { orderPriceControls, mapOrderPrices } from '../public/charts/order-prices.mjs';
import { addSegment, priceTag } from '../public/charts/exit-tags.mjs';
import { decisionRows } from '../public/views/decision-details.mjs';

const stamp = '2026-07-31 13:30';
const signal = { type: 'signal', stamp, orderId: 136, side: 'sell', orderType: 'limit', limit: 17.48 };
const reject = { ...signal, type: 'blocked', reason: 'daily_price_limit', upper: 15.15 };
const submit = { ...signal, type: 'submitted' };
const windows = [
  { start: '2026-07-31 13:00', time: stamp + ':00', firstEvent: 0, endEvent: 1 },
  { start: stamp, time: '2026-07-31 14:00:00', firstEvent: 1, endEvent: 3 },
].map(w => ({ ...w, shares: 1400, sellable: 1400, notes: [], levels: {} }));
const trace = { schema: 'DecisionTrace/v1', lines: [], windows };
const events = [{ type: 'triggered' }, signal, reject];

test('卖出计划在激活后的对应窗口绘制，拒绝不变成有效委托', () => {
  const plans = indexSellPlans(trace, events);
  assert.deepEqual(plans.windows.map(w => [w.time, w.sellPlan]), [[windows[1].time, 17.48]]);
  assert.equal(plans.activatedAt.get(windows[0].time), windows[1].time);
  assert.equal(sellPlanStatus(plans.atClose.get(windows[0].time)), '超涨停 15.15 · 未挂出');
  const replay = { events, decisionTrace: trace, priceWindows: [] };
  const html = orderPriceControls({ tradeReplay: replay });
  assert.match(html, /toggle-sell-plan"[^>]*checked/);
  assert.doesNotMatch(html, /toggle-order-prices/);
  const details = decisionRows(trace, events, [], '2026-07-31');
  assert.match(details, /17.48 · 超涨停 15.15 · 未挂出<\/td><td>—/);
});

test('按同一订单同一时刻核实受理，不把未成交当拒单，市价、买单不生成卖价', () => {
  assert.equal(sellPlanFor([{ ...signal, side: 'buy' }, { ...signal, orderType: 'market' }]), null);
  assert.equal(sellPlanFor([signal, { ...submit, orderId: 9 }, reject]).status, 'rejected');
  assert.equal(sellPlanFor([signal, { ...submit, stamp: '2026-07-31 14:00' }]).status, 'planned');
  const accepted = sellPlanFor([signal, submit, { ...reject, reason: 'limit_or_liquidity' }]);
  assert.equal(accepted.status, 'accepted');
  assert.match(priceTag('sellPlan', 17.48, accepted), /17.48 · 已受理/);
});

test('午休、隔夜以及缺少激活事实时不能在前一收盘显示之后的计划', () => {
  for (const time of ['2026-07-31 11:30:00', '2026-07-30 15:00:00']) {
    const other = { windows: [{ ...windows[0], time }, windows[1]] };
    assert.ok(!indexSellPlans(other, events).atClose.has(time));
  }
  assert.ok(!indexSellPlans(trace, [{ type: 'threshold' }, signal, reject]).atClose.has(windows[0].time));
  assert.equal(indexSellPlans(trace).windows.length, 0);
});

test('各周期标注保留元价格、空档与受理状态的变化', () => {
  const { windows: rows } = indexSellPlans(trace, events);
  for (const [tf, t] of [['30m','14:00'], ['1h','14:00'], ['1d','15:00']]) {
    const bars = [{ time: '2026-07-31 ' + t + ':00' }];
    const p = mapOrderPrices(rows, bars, tf, x => x, [['sellPlan', {}]]).lanes.sellPlan[0];
    assert.equal(p.price, 17.48);
    const segments = [];
    addSegment(segments, p, 0, 5, 2, false);
    addSegment(segments, { ...p, ordinal: p.ordinal+1 }, 5, 10, 2, true);
    addSegment(segments, { ...p, ordinal: p.ordinal+2, plan: { status: 'accepted' } }, 10, 15, 2, false);
    addSegment(segments, { ...p, ordinal: p.ordinal+4, plan: { status: 'accepted' } }, 20, 25, 2, false);
    assert.equal(segments.length, 3);
    assert.equal(segments[0].focus, 7.5);
  }
});

test('激活和退出分别标出半小时收盘方向', () => {
  assert.equal(priceTag('target', 14.7), '30分钟收盘 ≥ 14.70 启动跟踪');
  assert.equal(priceTag('trail', 14.45), '30分钟收盘 ≤ 14.45 触发卖出');
});
