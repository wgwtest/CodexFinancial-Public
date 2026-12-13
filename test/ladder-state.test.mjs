import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeTree } from '../strategy/contracts/rule-set.mjs';
import { ladderRuleSet } from '../strategy/rules/ladder/ladder-rule-set.mjs';

import { lastTriggerPrice } from '../strategy/rules/ladder/conditions.mjs';

const { describeState } = ladderRuleSet;
function fixture() {
  return {
    config: {
      rules: { ...ladderRuleSet.defaults.rules, betaEntry: 'priorBand' },
      risk: { ...ladderRuleSet.defaults.risk, betaExit: 'trail', betaProtectTail: true },
    },
    clock: { dayIndex: 11, barIndex: 4, barCount: 8 },
    portfolio: { shares: 100, sellableShares: 100, cash: 8000, cost: 1445, lastBuy: 14.45,
      lastBuyDay: 2, lastExitDay: -Infinity, cycle: { firstDay: 2, buys: 1, branch: 'default', net: 0 } },
    market: { lastKnown: 14.91, feature: { warm: true }, day: { reference: 14.7 }, atr: .7 },
    state: { ...ladderRuleSet.createState(), cycle: { tailSince: 11, peakClose: 14.91, exitReason: null, stage: 1 } },
    fee: () => 0,
  };
}

test('阶梯观察在收盘激活后使用新跟踪价，超限止盈单不等于退出', () => {
  const ctx = freezeTree(fixture());
  const view = describeState(ctx, [{ type: 'triggered', target: 14.7 }]);
  assert.equal(view.node, 'tracking');
  assert.equal(view.reason, '收盘 14.91 ≥ 激活价 14.70');
  assert.equal(view.plan, '暂停补仓，收盘 ≤ 14.45 触发退出');
  assert.equal(view.next[0].to, 'exitPending');
  const rejected = describeState(ctx, [{ type: 'blocked', reason: 'daily_price_limit', limit: 17.48 }]);
  assert.equal(rejected.node, 'tracking');
  assert.match(rejected.reason, /超出/);
});

test('收盘预览不提前锁定退出，也不将跨日参考价当成已知', () => {
  const ctx = fixture();
  ctx.market.lastKnown = 14.17;
  const result = describeState(ctx, []);
  assert.equal(result.node, 'exitPending');
  assert.match(result.plan, /待下一窗评估/);
  assert.equal(ctx.state.cycle.exitReason, null);
  ctx.clock.barIndex = 7;
  const overnight = describeState(ctx, []);
  assert.equal(overnight.node, 'tracking');
  assert.match(overnight.plan, /下一交易日/);
  ctx.state.cycle.exitReason = 'loss_exit';
  const unfilled = describeState(ctx, [{ type: 'blocked', reason: 'risk_order_unfilled' }]);
  assert.equal(unfilled.node, 'exitPending');
  assert.match(unfilled.reason, /止损.*未成交/);
});

test('跨窗挂单使用未结事实，补仓成交保持持仓，退出冷却有成交证据', () => {
  const ctx = fixture();
  ctx.state.cycle.tailSince = null;
  ctx.pending = { entryKind: 'add', orderId: 2, limit: 13.97, qty: 100, expires: 6 };
  const pending = describeState(ctx, []);
  assert.equal(pending.node, 'addPending');
  assert.ok(pending.next.some(route => route.to === 'holding' && route.condition.includes('未成交')));
  ctx.pending = null;
  ctx.portfolio.cycle.buys++;
  ctx.portfolio.lastBuyDay = ctx.clock.dayIndex;
  const added = describeState(ctx, [{ type: 'filled', price: 13.97, qty: 100 }]);
  assert.equal(added.node, 'holding');
  assert.match(added.reason, /补仓成交/);
  ctx.state.cycle = ctx.portfolio.cycle = null;
  ctx.portfolio.shares = 0;
  ctx.state.lossReentry = true;
  const sold = describeState(ctx, [
    { type: 'signal', reason: 'trail_exit', orderId: 3 },
    { type: 'filled', sellableBefore: 200, price: 14.14, qty: 200, orderId: 3 },
  ]);
  assert.equal(sold.node, 'cooldown');
  assert.match(sold.reason, /跟踪退出成交/);
  ctx.state.lossReentry = false;
  assert.equal(describeState(ctx, []).node, 'flat');
  ctx.pending = { entryKind: 'buy', orderId: 4, limit: 14, qty: 100, expires: 6 };
  assert.equal(describeState(ctx, []).node, 'entryPending');
});

test('跟踪退出参考用满足真实比较的最高分位，避免四舍五入提前一分', () => {
  for (const limit of [14.449, 14.45, 14.4501, 14.449999999999, 13.37, 12.5999]) {
    const quote = lastTriggerPrice(limit);
    assert.ok(quote <= limit);
    assert.ok((Math.round(quote * 100) + 1) / 100 > limit);
  }
  const ctx = fixture();
  ctx.config.risk.betaProtectTail = false;
  ctx.config.risk.betaTrailATR = 1;
  ctx.market.atr = .461;
  ctx.market.lastKnown = 14.45;
  ctx.portfolio.priceSum = 1445;
  const view = describeState(ctx, []);
  assert.equal(view.node, 'tracking');
  assert.match(view.plan, /≤ 14\.44/);
  assert.equal(ladderRuleSet.observeDecision(ctx).levels.trail, 14.44);
  ctx.market.lastKnown = 14.44;
  assert.equal(describeState(ctx, []).node, 'exitPending');
});
