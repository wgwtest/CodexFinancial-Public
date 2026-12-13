import { createDecisionTrace } from '../contracts/decision-trace.mjs';
import { tradingPolicy, insideDailyBand } from '../../contracts/trading-policy.mjs';
// 回测引擎：编排时钟、规则、撮合、账本和结果汇总。
// 不导入任何具体规则实现，也不访问文件系统、网络或 HTTP。
import assert from 'node:assert/strict';
import { createPortfolioLedger } from './portfolio-ledger.mjs';
import { assertRuleSet, assertOrderIntent, createRuleContext, freezeTree } from '../contracts/rule-set.mjs';
import { assertExecution } from '../contracts/execution.mjs';

const starts = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
const endDate = stamp => stamp.slice(0, 10);

/**
 * 运行一次回测。
 * @param {object[]} input 回测输入交易日
 * @param {object} options
 * @param {object} options.config 已解析的分组配置 {rules, risk, execution}
 * @param {object} options.ruleSet 规则集合
 * @param {object} options.execution 撮合适配器
 * @param {number} options.capital 初始资金
 * @param {object} [options.runtime] 运行期开关集合
 */
export function runBacktest(input, { config, ruleSet, execution, capital, symbol, start = 0, end = input.length - 1,
  trace = true, runtime = {} }) {
  assertRuleSet(ruleSet);
  assertExecution(execution);
  config = freezeTree(structuredClone(config));
  const execConfig = config.execution;
  const features = ruleSet.createFeatures(config);
  let feature;
  const state = ruleSet.createState();
  const schedule = ruleSet.schedule(config);
  const priority = ruleSet.executionPriority(config);
  const ledger = createPortfolioLedger(capital);
  const trades = [], daily = [], marks = [], orders = [], blocks = [], priceWindows = [];
  const counts = new Map();
  const events = [];
  const decisions = trace ? createDecisionTrace(ruleSet, config) : null;
  const record = (type, stamp, data) => {
    if (trace) events.push({ ...data, eventId: events.length + 1, type, stamp });
  };
  const block = (stamp, reason, detail = {}) => {
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
    if (trace) blocks.push({ ...detail, stamp, reason });
    record('blocked', stamp, { ...detail, reason });
  };
  let sequence = 0;
  for (let i = 0; i <= end; i++) {
    const day = input[i];
    const atr = day.atrBefore;
    const policy = tradingPolicy(symbol, day);
    const opening = freezeTree({ policy, date: day.date, reference: day.reference, atrBefore: atr,
      dividend: day.dividend, splitRatio: day.splitRatio, noTrade: day.noTrade,
      benchmarks: structuredClone(day.betaContext), b: [] });
    feature = freezeTree(features.open(opening));
    // 生成副本，不冻结或泄漏输入仓储的对象。仅已完成窗口进入规则视图。
    const completed = [];
    const closeSession = () => features.close(freezeTree({ ...opening, open: day.open,
      close: day.close, b: completed }));
    if (i < start) {
      completed.push(...structuredClone(day.b));
      closeSession();
      continue;
    }
    const fee = execution.feeModel(execConfig, day.date);
    let pending = null;
    let lastKnown = day.reference;

    const adjustments = ledger.applyCorporateAction(day, execConfig);
    for (const action of adjustments) record(action.side, action.stamp, action);
    if (adjustments.length) ruleSet.onCorporateAction({ dividend: day.dividend, splitRatio: day.splitRatio },
      createRuleContext({ config, clock: { dayIndex: i }, market: { day: opening, feature, atr, lastKnown },
        portfolio: ledger.snapshot(), pending, fee, state, runtime, reservedBuyWindow: false }));

    ruleSet.onDay(createRuleContext({ config, clock: { dayIndex: i },
      market: { day: opening, feature, atr, lastKnown }, portfolio: ledger.snapshot(), pending, fee, state,
      runtime, reservedBuyWindow: false }));

    for (let j = 0; j < day.b.length; j++) {
      const bar = day.b[j];
      const bars = execConfig.fineExecution && bar.fine ? bar.fine : [bar];
      const seen = j ? day.b[j - 1].stamp : input[i - 1]?.b.at(-1).stamp ?? null;
      const stamp = day.date + ' ' + starts[j];
      const clock = { knownUntil: seen, dayIndex: i, barIndex: j, slot: schedule.get(j), stamp, barCount: day.b.length,
        previousStamp: input[i - 1]?.b.at(-1).stamp };
      const visible = () => freezeTree({ ...opening, open: completed[0]?.o, b: completed.slice() });
      let market = { day: visible(), feature, atr, lastKnown };
      const marketForExecution = { day: { ...day, policy }, bars, runtime };
      const context = reservedBuyWindow => createRuleContext({ config, clock, market,
        portfolio: ledger.snapshot(), pending, fee, state, runtime, reservedBuyWindow });

      let sold = false;
      let trigger = null;
      let exitReason = null;
      const prices = trace ? { time: bar.stamp } : null;
      const preplanned = priority === 'buy_windows' ? ruleSet.planEntry(context(false)) : null;
      const reservedBuyWindow = priority === 'buy_windows' &&
        (pending || preplanned?.order.qty > 0 && !preplanned.miss);

      const beforeExit = ledger.snapshot();
      const decision = decisions?.observe(context(!!reservedBuyWindow), bar.stamp, events.length);
      const rejection = limit => insideDailyBand(limit, policy)
        ? { reason: 'price_cage_rejected' }
        : { reason: 'daily_price_limit', lower: policy.lower, upper: policy.upper };
      if (beforeExit.shares) {
        const exit = ruleSet.planExit(context(reservedBuyWindow));
        exitReason = exit.reason;
        if (exitReason && pending) {
          record('cancelled', stamp, { orderId: pending.orderId, reason: exitReason });
          pending = null;
        }
        if (exit.sell?.intent?.qty > beforeExit.shares) throw new Error('卖出意图超过持仓');
        if (exit.sell?.intent && (exit.sell.intent.qty > beforeExit.sellableShares ||
            (exit.sell.useLastLot && beforeExit.lockedShares))) {
          block(stamp, 't_plus_one', { side: 'sell', qty: exit.sell.intent.qty });
        } else if (exit.sell?.intent) {
          const { limit, useLastLot, intent } = exit.sell;
          const quantity = intent.qty;
          const reason = intent.reason;
          const order = { orderId: ++sequence, side: 'sell', stamp, qty: quantity,
            orderType: intent.type, reason, knownUntil: seen };
          if (intent.type === 'limit') order.limit = limit;
          const request = assertOrderIntent({ side: 'sell', type: intent.type, qty: quantity, limit }, beforeExit.sellableShares);
          record('signal', stamp, order);
          const accepted = intent.type === 'market' || execution.accepts(request, marketForExecution, execConfig);
          let fill = null;
          if (!accepted) {
            const refused = rejection(limit);
            block(stamp, refused.reason, { ...order, ...refused });
          }
          else {
            if (trace) orders.push(order);
            record('submitted', stamp, order);
            if (prices && intent.type === 'limit') prices.sell = limit;
            fill = execution.tryFill(request, marketForExecution, execConfig);
            if (!fill) {
              block(bar.stamp, intent.type === 'market' ? 'risk_order_unfilled' : 'limit_or_liquidity', order);
              record('expired', bar.stamp, { orderId: order.orderId });
            }
          }
          if (fill) {
            const f = fee(fill.price, quantity, 'sell');
            assert(fill.price > 0);
            const applied = ledger.applySell({ qty: quantity, price: fill.price, fee: f, useLastLot });
            record('filled', fill.bar.stamp, { orderId: order.orderId, price: fill.price, qty: quantity,
              sellableBefore: beforeExit.sellableShares, consumedLots: applied.consumedLots });
            trades.push({ ...order, price: fill.price, fee: f, sharesAfter: ledger.snapshot().shares,
              sellableBefore: beforeExit.sellableShares, consumedLots: applied.consumedLots,
              costBefore: applied.basis, net: applied.net, reason, lastBuyDate: beforeExit.lastBuyDate,
              fillWindowEnd: fill.bar.stamp, fillType: fill.fillType, knownUntil: seen });
            sold = true;
            if (pending) record('cancelled', stamp, { orderId: pending.orderId, reason: 'sold' });
            pending = null;
            if (applied.closed) {
              const entryDate = input[beforeExit.cycle.firstDay].date;
              ledger.closeCycle({ entryDate, exitDate: day.date, heldDays: exit.age, reason });
              ledger.markExitDay(i);
              const directives = ruleSet.onFill({ side: 'sell', closed: true, clip: false, reason,
                cycleNet: applied.cycleNet, dayIndex: i, price: fill.price, atr, cashBefore: beforeExit.cash },
              context(false));
              if (directives.resetAccountGate) {
                ledger.applyAccountGate({ resetPeak: directives.resetAccountPeak });
              }
            } else {
              ruleSet.onFill({ side: 'sell', closed: false, clip: applied.clip, reason,
                cycleNet: applied.cycleNet, dayIndex: i, price: fill.price, atr, cashBefore: beforeExit.cash },
              context(false));
            }
          }
        }
        if (!sold && !reservedBuyWindow && beforeExit.sellableShares > 0) trigger = exit.trigger;
      }

      if (!sold && !exitReason && !pending) {
        const planned = priority === 'buy_windows' ? preplanned : ruleSet.planEntry(context(reservedBuyWindow));
        if (planned) {
          const { miss, blockedBy } = planned;
          const order = { ...planned.order, orderId: ++sequence, orderType: 'limit',
            resting: !!planned.resting, knownUntil: seen, entryKind: ledger.snapshot().shares ? 'add' : 'buy' };
          record('signal', stamp, order);
          if (order.side !== 'buy' || !Number.isInteger(order.expires) || order.expires < j || order.expires >= day.b.length ||
              !seen || typeof order.signalAt !== 'string' || order.signalAt > seen || order.stamp !== stamp) {
            throw new Error('买入意图的方向、有效期或信号时点无效');
          }
          if (order.qty > 0) assertOrderIntent({ side: 'buy', type: 'limit', qty: order.qty, limit: order.limit });
          const affordable = order.qty * order.limit + fee(order.limit, order.qty, 'buy') <= ledger.snapshot().cash + 1e-6;
          const cageOK = execution.accepts({ side: 'buy', limit: order.limit }, marketForExecution, execConfig);
          if (order.qty > 0 && !miss && cageOK && affordable) {
            pending = freezeTree(structuredClone(order));
            if (trace) orders.push(pending);
            record('submitted', stamp, pending);
          }
          else {
            const refused = !cageOK ? rejection(order.limit) : {};
            block(stamp, miss ? 'forced_missed_order' : refused.reason ?? (!affordable ? 'cash' : blockedBy ?? 'risk_budget'),
              { ...order, lower: refused.lower, upper: refused.upper });
          }
        }
      }

      if (pending) {
        const resting = pending.resting;
        if (prices) prices[pending.entryKind] = pending.limit;
        const fill = execution.tryFill(assertOrderIntent({ side: 'buy', type: 'limit', qty: pending.qty,
          limit: pending.limit, resting }), marketForExecution, execConfig);
        if (fill) {
          const quantity = pending.qty;
          const f = fee(fill.price, quantity, 'buy');
          const beforeBuy = ledger.snapshot();
          const debit = quantity * fill.price + f;
          assert(debit <= beforeBuy.cash + 1e-6);
          assert(quantity % 100 === 0 && quantity > 0);
          assert(fill.bar.stamp > pending.signalAt);
          const applied = ledger.applyBuy({ qty: quantity, price: fill.price, fee: f, dayIndex: i,
            date: day.date, branch: pending.branch });
          ruleSet.onFill({ side: 'buy', closed: false, clip: false, reason: null, cycleNet: 0, dayIndex: i,
            price: fill.price, atr, cashBefore: beforeBuy.cash, order: pending, cycleOpened: applied.cycleOpened },
          context(false));
          const afterBuy = ledger.snapshot();
          record('filled', fill.bar.stamp, { orderId: pending.orderId, price: fill.price, qty: quantity });
          trades.push({ ...pending, stamp, price: fill.price, fee: f, cashAfter: afterBuy.cash,
            sharesAfter: afterBuy.shares, fillWindowEnd: fill.bar.stamp, fillType: fill.fillType });
          pending = null;
        } else if (j >= pending.expires) {
          block(bar.stamp, 'limit_or_liquidity', pending);
          record('expired', bar.stamp, { orderId: pending.orderId });
          pending = null;
        }
      }

      completed.push(freezeTree(structuredClone(bar)));
      market = { day: visible(), feature, atr, lastKnown: bar.c };
      const eligible = trigger && beforeExit.shares === ledger.snapshot().shares;
      if (eligible) {
        record('threshold', stamp, { key: trigger.key, target: trigger.price, knownUntil: seen });
      }
      if (prices && Object.keys(prices).length > 1) priceWindows.push(prices);
      const closing = () => createRuleContext({ ...context(reservedBuyWindow),
        clock: { ...clock, knownUntil: bar.stamp, stamp: bar.stamp } });
      if (eligible && trigger.matches(bar.c)) {
        ruleSet.onTrigger({ dayIndex: i, price: bar.c, atr }, closing());
        if (pending) record('cancelled', bar.stamp, { orderId: pending.orderId, reason: 'triggered' });
        pending = null;
        record('triggered', bar.stamp, { target: trigger.price, qty: beforeExit.sellableShares });
      }
      if (decision) {
        decision.endEvent = events.length;
        decision.high = bar.h;
        decision.low = bar.l;
        decision.close = bar.c;
      }
      lastKnown = bar.c;
      ruleSet.onBarClose({ price: bar.c }, closing());
      const value = ledger.mark(bar);
      decisions?.close?.(decision, closing(), events);
      const afterBar = ledger.snapshot();
      assert(afterBar.cash >= -1e-6 && afterBar.shares >= 0 && Number.isInteger(afterBar.shares));
      if (trace || j === day.b.length - 1) {
        const mark = { stamp: bar.stamp, equity: value, cash: afterBar.cash, shares: afterBar.shares, close: bar.c };
        if (trace) marks.push(mark);
        if (j === day.b.length - 1) daily.push(mark);
      }
    }
    closeSession();
  }

  const close = input[end].close;
  const closeFee = execution.feeModel(execConfig, input[end].date);
  const facts = ledger.facts();
  const finalPortfolio = ledger.snapshot();
  const equity = facts.cash + facts.shares * close;
  const liquidation = facts.shares
    ? facts.cash + facts.shares * (close - execConfig.slip) - closeFee(close - execConfig.slip, facts.shares, 'sell')
    : facts.cash;
  const { breakeven, target } = ruleSet.finalize(createRuleContext({ config,
    clock: { dayIndex: end }, market: { day: freezeTree(structuredClone(input[end])), feature, atr: input[end].atrBefore, lastKnown: close }, portfolio: finalPortfolio, pending: null, fee: closeFee, state,
    runtime, reservedBuyWindow: false }));
  const summary = {
    ruleSet: ruleSet.id,
    capital,
    from: input[start].date,
    to: input[end].date,
    markedNet: equity - capital,
    liquidationNet: liquidation - capital,
    markedReturnPct: 100 * (equity - capital) / capital,
    liquidationReturnPct: 100 * (liquidation - capital) / capital,
    cash: facts.cash,
    shares: facts.shares,
    fees: facts.fees,
    realized: facts.realized,
    unrealized: facts.shares * close - facts.cost,
    average: facts.shares ? facts.priceSum / facts.shares : null,
    breakeven,
    target,
    maxDDPct: facts.maxDD * 100,
    lowBoundDDPct: facts.lowDD * 100,
    maxShares: facts.maxShares,
    maxDeployed: facts.maxDeployed,
    minCash: facts.minCash,
    exposedFraction: facts.exposureBars / facts.nMarks,
    meanExposure: facts.exposureSum / facts.nMarks,
    worstCycleFloatingLoss: facts.worstFloating,
    closedCycles: facts.cycles.length,
    profitableCycles: facts.cycles.filter(cycle => cycle.net > 0).length,
    lossCycles: facts.cycles.filter(cycle => cycle.net < 0).length,
    longestClosedDays: Math.max(0, ...facts.cycles.map(cycle => cycle.heldDays)),
    openHeldDays: facts.cycle ? end - facts.cycle.firstDay : 0,
    buys: trades.filter(trade => trade.side === 'buy').length,
    cashBlocks: counts.get('cash') ?? 0,
    capBlocks: counts.get('risk_budget') ?? 0,
    blockedBy: Object.fromEntries(counts),
  };
  assert(Math.abs(summary.markedNet - facts.realized - summary.unrealized) < 1e-6);
  assert(Math.abs(daily.at(-1).equity - equity) < 1e-6);
  assert(trades.every(trade => trade.side !== 'sell' || trade.consumedLots.every(lot => lot.date < endDate(trade.stamp))));
  return { config, summary, trades, cycles: facts.cycles, marks, daily, blocks, orders, priceWindows, events, decisionTrace: decisions?.trace };
}
