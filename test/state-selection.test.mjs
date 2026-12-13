import test from 'node:test';
import assert from 'node:assert/strict';
import { indexStateWindows } from '../public/controllers/state-selection.mjs';
import { stateToolbar, stateDiagram } from '../public/views/strategy-state.mjs';
import { createAppStore } from '../public/state/app-store.mjs';
import { decisionRows } from '../public/views/decision-details.mjs';
import { tradeNeighbors, matchTradeCandles } from '../public/charts/trade-overlay.mjs';
import { closes } from '../public/state/window-time.mjs';

const stamp = t => Date.parse(t.replace(' ', 'T') + '+08:00') / 1000;
const times = ['2026-07-31', '2026-08-03'].flatMap(date => closes.map(close => date + ' ' + close + ':00'));
const rows = times.map(time => ({ time }));
const bars = size => times.filter((_, i) => (i + 1) % size === 0).map(t => ({ time: stamp(t), date: t.slice(0, 10) }));

test('选中 K 线取末窗，精确成交或步进可定位同日不同窗口和午休、跨周两侧', () => {
  for (const [frame, size] of [['1d', 8], ['1h', 2], ['30m', 1]]) {
    const chart = bars(size);
    const { items, byCandle, byTime } = indexStateWindows(rows, chart, stamp, frame);
    assert.equal(items.length, 16);
    for (const [i, bar] of chart.entries()) assert.equal(byCandle.get(bar.time), (i + 1) * size - 1);
    for (const [i, time] of times.entries()) {
      assert.equal(byTime.get(stamp(time)), i);
      assert.equal(items[i].bar, chart[Math.floor(i / size)]);
    }
    assert.equal(items[4].row.time, '2026-07-31 13:30:00');
    assert.equal(items[8].row.time, '2026-08-03 10:00:00');
  }
});

test('缺失行情时不能将状态挪到同日后一个小时或下个交易日', () => {
  const { byTime, items } = indexStateWindows(rows, bars(2).slice(1, 4), stamp, '1h');
  assert.equal(items.length, 6);
  assert.equal(byTime.has(stamp(times[0])), false);
  assert.equal(byTime.has(stamp(times[1])), false);
  assert.equal(byTime.has(stamp(times[8])), false);
  assert.equal(items[0].row.time, times[2]);
});

test('不猜旧轨迹的状态，状态图不耦合阶梯节点且安全显示文本、分支及终点', () => {
  assert.equal(stateToolbar(), '');
  assert.equal(stateToolbar({ lines: [], windows: rows }), '');
  assert.match(stateToolbar({ lines: [{}], windows: rows }), /重跑/);
  const trace = { stateGraph: { schema: 'StrategyStateGraph/v1' }, windows: rows };
  assert.doesNotMatch(stateToolbar(trace), /toggle-state/);
  const labels = new Map([['a', '<观察>'], ['b', '回归'], ['c', '再评估']]);
  const after = { node: 'a', previous: null, next: [], reason: '9.60 < 9.80', plan: '<script>', loop: '' };
  const terminal = stateDiagram(labels, after);
  assert.match(terminal, /&lt;观察&gt;/);
  assert.doesNotMatch(terminal, /sf-past|sf-future|sf-loop|<script>/);
  after.previous = 'c';
  after.loop = '维持';
  after.next = [{ to: 'b', condition: 'B' }, { to: 'c', condition: 'C' }];
  const alternate = stateDiagram(labels, after, 1);
  assert.match(alternate, /sf-past/);
  assert.match(alternate, /sf-loop/);
  assert.match(alternate, /分支 2\/2/);
  assert.match(alternate, /<dd>C<\/dd>/);
  assert.match(stateToolbar({ ...trace, windows: [{ after }] }), /toggle-state/);
});

test('决策明细只标亮选定收盘，切换周期保留精确选择，切换回放清除', () => {
  const windows = rows.map(row => ({ ...row, start: row.time, notes: [], levels: {} }));
  const markup = decisionRows({ lines: [], windows }, [], [], '2026-07-31', times[4]);
  assert.equal(markup.match(/sf-selected/g).length, 1);
  assert.match(markup, /sf-selected"><td>13:30/);
  const { state, actions } = createAppStore({ stateWindow: times[4], showStrategyState: true, strategyView: 'a' });
  actions.applyBootstrap({ strategyRuns: [{ id: 'a' }, { id: 'b' }] }, []);
  assert.equal(state.timeframe, '30m');
  actions.setTimeframe('1d');
  assert.equal(state.stateWindow, times[4]);
  actions.openRun('b');
  assert.equal(state.stateWindow, null);
  assert.equal(state.showStrategyState, false);
});

test('同一根日 K 的两笔成交分别导航，未成交时不冒用其他时点的仓位', () => {
  const trades = [rows[1], rows[4]];
  assert.deepEqual(tradeNeighbors(trades, times[0]), { previous: -1, current: -1, next: 0 });
  assert.deepEqual(tradeNeighbors(trades, times[1]), { previous: -1, current: 0, next: 1 });
  assert.deepEqual(tradeNeighbors(trades, times[3]), { previous: 0, current: -1, next: 1 });
  assert.deepEqual(tradeNeighbors(trades, times[4]), { previous: 0, current: 1, next: 2 });
  assert.deepEqual(tradeNeighbors(trades, times[5]), { previous: 1, current: -1, next: -1 });
});

test('细粒度成交保留原时刻，以订单事件归属半小时，同时支持日线与逐笔双向定位', () => {
  const fill = { time: '2026-07-31 10:05:00', orderId: 9 };
  const replay = {
    decisionTrace: { windows: [
      { ...rows[0], firstEvent: 0, endEvent: 1 }, { ...rows[1], firstEvent: 1, endEvent: 3 },
    ] },
    events: [
      { type: 'filled', orderId: 8 }, { type: 'submitted', orderId: 9 }, { type: 'filled', orderId: 9 },
    ],
  };
  for (const [frame, size] of [['1d', 8], ['1h', 2], ['30m', 1]]) {
    const result = matchTradeCandles([fill], bars(size), stamp, replay, frame);
    assert.equal(result[0].time, fill.time);
    assert.equal(result[0].windowTime, times[1]);
    assert.equal(result[0].candleTime, stamp(times[frame === '1d' ? 7 : 1]));
    assert.equal(tradeNeighbors(result, times[1]).current, 0);
    assert.equal(tradeNeighbors(result, times[0]).current, -1);
  }
  assert.equal(matchTradeCandles([fill], bars(1).slice(2), stamp, replay, '30m').length, 0);
});
