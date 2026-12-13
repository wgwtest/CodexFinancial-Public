import assert from 'node:assert/strict';
import test from 'node:test';
import { createDecisionTrace } from '../strategy/contracts/decision-trace.mjs';
import { runBacktest } from '../strategy/core/backtest-engine.mjs';
import { conservativeExecution as execution } from '../strategy/execution/conservative-execution.mjs';
import { fixedRuleSet } from '../strategy/rules/fixtures/fixed-rule-set.mjs';
import { demoDays } from '../market/adapters/synthetic-market.mjs';

const stateGraph = { nodes: [{ id: 'cash', label: '空仓' }, { id: 'own', label: '持仓' }] };
const result = { node: 'cash', reason: '尚未买入', plan: '等待', next: [{ to: 'own', condition: '买成' }], loop: '' };

const ruleSet = {
  ...fixedRuleSet, stateGraph,
  createState: () => ({ count: 0 }),
  onBarClose(_, { state }) { state.count++; },
  planEntry(context) {
    const plan = fixedRuleSet.planEntry(context);
    if (plan) plan.order.limit = context.market.day.policy.upper;
    return plan;
  },
  describeState({ clock, market, portfolio, state, runtime }, events) {
    assert.equal(runtime, undefined);
    assert.equal(clock.knownUntil, clock.stamp);
    assert.equal(state.count, clock.dayIndex * 8 + clock.barIndex + 1);
    assert.equal(market.day.b.length, clock.barIndex + 1);
    assert.equal(market.day.b.at(-1).stamp, clock.stamp);
    assert.equal(market.day.b.at(-1).c, market.lastKnown);
    assert.ok(portfolio.accountPeak >= portfolio.cash + portfolio.shares * market.lastKnown);
    assert.throws(() => state.count++, TypeError);
    assert.throws(() => portfolio.shares++, TypeError);
    assert.throws(() => market.day.b.at(-1).c++, TypeError);
    assert.throws(() => events.push({}), TypeError);
    if (events.length) assert.throws(() => { events[0].type = 'invalid'; }, TypeError);
    const fill = events.find(event => event.consumedLots);
    if (fill) assert.throws(() => fill.consumedLots[0].qty++, TypeError);
    return { ...result, node: portfolio.shares ? 'own' : 'cash', reason: events.map(e => e.type).join(' ') || '无事件',
      next: portfolio.shares ? [] : result.next, shares: 999, average: -5, previous: 'invalid' };
  },
};

const run = (rules = ruleSet, options = {}, days = demoDays) =>
  runBacktest(days, { ruleSet: rules, execution, config: { execution: execution.defaults },
    symbol: 'DEMO', capital: 100000, end: 1, runtime: { future: true }, ...options });

test('收盘状态来自当窗成交、记账和规则更新之后，来路为上一个不同状态', () => {
  const replay = run();
  const { windows, stateGraph: graph } = replay.decisionTrace;
  assert.deepEqual(graph, { schema: 'StrategyStateGraph/v1', nodes: stateGraph.nodes });
  assert.equal(windows.length, 16);
  assert.equal(windows[0].after.previous, null);
  assert.equal(windows[0].after.reason, '无事件');
  assert.equal(windows[1].start, windows[0].time.slice(0, 16));
  assert.equal(windows[1].shares, 0);
  assert.equal(windows[1].after.node, 'own');
  assert.equal(windows[1].after.shares, 100);
  assert.equal(windows[1].after.average, replay.trades[0].price);
  assert.equal(windows[1].after.reason, 'signal submitted filled');
  assert.equal(windows[7].after.previous, 'cash');
  assert.equal(windows[8].shares, 100);
  assert.equal(windows[8].after.node, 'cash');
  assert.equal(windows[8].after.average, null);
  assert.equal(windows[15].after.previous, 'own');
  assert.notEqual(windows[15].after.next[0], result.next[0]);
});

test('未来窗口的不同成交不改变历史前缀，开启或关闭投影均不改变交易', () => {
  const replay = run();
  const prefix = run(ruleSet, { end: 0 });
  assert.deepEqual(replay.decisionTrace.windows.slice(0, 8), prefix.decisionTrace.windows);
  const changed = structuredClone(demoDays.slice(0, 2));
  changed[0].b[3].c = changed[0].b[3].h;
  assert.deepEqual(run(ruleSet, {}, changed).decisionTrace.windows.slice(0, 3), replay.decisionTrace.windows.slice(0, 3));
  const noPlugin = run(fixedRuleSetForComparison());
  assert.equal('stateGraph' in noPlugin.decisionTrace, false);
  assert.ok(noPlugin.decisionTrace.windows.every(row => !('after' in row)));
  const silent = run(ruleSet, { trace: false });
  assert.equal(silent.decisionTrace, undefined);
  for (const sample of [noPlugin, silent]) {
    for (const key of ['summary', 'trades', 'cycles', 'daily']) assert.deepEqual(sample[key], replay[key]);
  }
  assert.deepEqual(replay.marks, noPlugin.marks);
});

function fixedRuleSetForComparison() {
  const { stateGraph, describeState, ...rules } = ruleSet;
  return rules;
}

test('节点声明和收盘解释必须成对，拒绝冲突的节点、无效引用和非文本计划', () => {
  const describeState = () => result;
  for (const plugin of [
    { stateGraph }, { describeState }, { stateGraph: { nodes: [] }, describeState },
    ...[{ id: 'cash', label: '重复' }, { id: null, label: '缺失' }, { id: 'ss', label: ' ' }].map(node =>
      ({ stateGraph: { nodes: [...stateGraph.nodes, node] }, describeState })),
  ]) assert.throws(() => createDecisionTrace(plugin), /状态/);
  for (const change of [
    { node: 'missing' }, { reason: ' ' }, { plan: {} }, { loop: 1 }, { next: {} },
    { next: [{ to: 'missing', condition: '条件' }] }, { next: [{ to: 'own' }] },
  ]) assert.throws(() => run({ ...ruleSet, describeState: () => ({ ...result, ...change }) }), /状态/);
});
