import assert from 'node:assert/strict';
import test from 'node:test';
import { createDecisionTrace } from '../strategy/contracts/decision-trace.mjs';
import { conservativeExecution } from '../strategy/execution/conservative-execution.mjs';
import { mapOrderPrices, orderPriceControls } from '../public/charts/order-prices.mjs';
import { decisionRows } from '../public/views/decision-details.mjs';

const line = { id: 'quote', label: '参考价', role: 'entry', description: '按窗口观察' };
const context = {
  state: { inner: { count: 1 } }, market: { lastKnown: 10 }, portfolio: { shares: 0, sellableShares: 0 },
  clock: { stamp: '2026-01-05 10:00', knownUntil: '2026-01-05 10:00:00' }, runtime: { future: true },
};

test('决策观察不泄漏运行期和下一窗口数据，拒绝写入策略及未知线', () => {
  const observer = observeDecision => createDecisionTrace({ decisionLines: [line], observeDecision });
  const recording = observer(view => {
    assert.equal(view.runtime, undefined);
    assert.equal(view.close, undefined);
    assert.throws(() => { view.state.inner.count++; }, TypeError);
    return { levels: { quote: view.market.lastKnown } };
  });
  const row = recording.observe(context, '2026-01-05 10:30:00', 2);
  assert.deepEqual(row.levels, { quote: 10 });
  assert.equal(row.firstEvent, 2);
  assert.equal(context.state.inner.count, 1);
  assert.throws(() => createDecisionTrace({ decisionLines: [line, line], observeDecision() {} }), /重复/);
  assert.throws(() => createDecisionTrace({ decisionLines: [{ ...line, id: 'time' }], observeDecision() {} }), /无效/);
  for (const levels of [{ future: 2 }, { quote: 0 }, { quote: NaN }]) {
    assert.throws(() => observer(() => ({ levels })).observe(context), /无效/);
  }
});

test('买卖两侧均在受理前拦截超出日价格范围的委托，边界本身有效', () => {
  const market = { day: { date: '2026-07-31', policy: { lower: 9, upper: 11 } } };
  for (const side of ['buy', 'sell']) {
    for (const limit of [8.99, 9, 11, 11.01]) {
      assert.equal(conservativeExecution.accepts({ side, limit }, market, { betaPriceCage: false }), limit === 9 || limit === 11);
    }
  }
});

test('三种周期均保持半小时顺序、价格跳变和缺口，不合并成日均价', () => {
  const t = h => '2026-07-31 ' + h + ':00';
  const rows = ['10:00','10:30','11:00','11:30','13:30','14:00','14:30','15:00']
    .map((h, i) => ({ time: t(h), quote: i === 2 ? undefined : 10 + i }));
  for (const [frame, size] of [['1d', 8], ['1h', 2], ['30m', 1]]) {
    const bars = rows.filter((_, i) => i % size === size - 1);
    const { lanes, byCandle } = mapOrderPrices(rows, bars, frame, x => x, [['quote', line]]);
    assert.equal(byCandle.get(bars[0].time).length, size);
    assert.deepEqual(lanes.quote.map(x => x.ordinal), [0, 1, 3, 4, 5, 6, 7]);
    assert.deepEqual(lanes.quote.map(x => x.price), [10, 11, 13, 14, 15, 16, 17]);
    assert.equal(lanes.quote.at(-1).offset + .5 / size, .5);
  }
});

test('旧回放提示重跑。新回放默认展示决策，超限价只在拒绝说明中出现', () => {
  const tradeReplay = { priceWindows: [{ time: '2026-07-31 14:30:00', buy: 13 }] };
  assert.match(orderPriceControls({ tradeReplay }), /重新运行/);
  const row = { start: '2026-07-31 13:30', time: '2026-07-31 14:00:00', shares: 100, sellable: 100,
    levels: { quote: 14.45 }, notes: ['<条件>'], firstEvent: 1, endEvent: 2 };
  const trace = { schema: 'DecisionTrace/v1', lines: [line], windows: [row] };
  const controls = orderPriceControls({ tradeReplay: { ...tradeReplay, decisionTrace: trace } });
  assert.match(controls, /id="toggle-decisions"[^>]+checked/);
  assert.doesNotMatch(controls, /id="toggle-order-prices"[^>]+checked/);
  const html = decisionRows(trace, [{ type: 'filled', qty: 100 }, { type: 'blocked',
    reason: 'daily_price_limit', limit: 17.48, lower: 12.39, upper: 15.15 }], tradeReplay.priceWindows, '2026-07-31');
  assert.match(html, /拒绝 17.48，.*15.15/);
  assert.match(html, /&lt;条件&gt;/);
  assert.doesNotMatch(html, /成交|买 13/);
});
