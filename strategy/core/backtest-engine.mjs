// 回测引擎：编排时钟、规则、撮合、账本和结果汇总。
// 不导入任何具体规则实现，也不访问文件系统、网络或 HTTP。
import assert from 'node:assert/strict';
import { createPortfolioLedger } from './portfolio-ledger.mjs';
import { assertRuleSet, assertOrderIntent, createRuleContext } from '../contracts/rule-set.mjs';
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
export function runBacktest(input, { config, ruleSet, execution, capital, start = 0, end = input.length - 1,
  trace = true, runtime = {} }) {
  assertRuleSet(ruleSet);
  assertExecution(execution);
  const { rules, risk } = config;
  const execConfig = config.execution;
  const features = ruleSet.prepare(input, config);
  const state = ruleSet.createState();
  const schedule = ruleSet.schedule(config);
  const priority = ruleSet.executionPriority(config);
  const ledger = createPortfolioLedger(capital);
  const trades = [], daily = [], marks = [], orders = [], blocks = [], priceWindows = [];
  const block = (stamp, reason, detail = {}) => { if (trace) blocks.push({ stamp, reason, ...detail }); };

  for (let i = start; i <= end; i++) {
    const day = input[i];
    const feature = features[i];
    const atr = day.atrBefore;
    const broad = day.betaContext?.[rules.betaMarketProxy ?? 'mixed'];
    const fee = execution.feeModel(execConfig, day.date);
    let pending = null;
    let lastKnown = day.reference;

    const events = ledger.applyCorporateAction(day, execConfig);
    if (trace) orders.push(...events);
    if (events.length) ruleSet.onCorporateAction({ dividend: day.dividend, splitRatio: day.splitRatio },
      createRuleContext({ config, clock: { dayIndex: i }, market: { day, feature, atr, broad, lastKnown },
        portfolio: ledger.snapshot(), pending, fee, state, runtime, reservedBuyWindow: false }));

    ruleSet.onDay(createRuleContext({ config, clock: { dayIndex: i },
      market: { day, feature, atr, broad, lastKnown }, portfolio: ledger.snapshot(), pending, fee, state,
      runtime, reservedBuyWindow: false }));

    for (let j = 0; j < day.b.length; j++) {
      const bar = day.b[j];
      const bars = execConfig.fineExecution && bar.fine ? bar.fine : [bar];
      const seen = j ? day.b[j - 1].stamp : input[i - 1]?.b.at(-1).stamp ?? null;
      const stamp = day.date + ' ' + starts[j];
      const clock = { dayIndex: i, barIndex: j, slot: schedule.get(j), stamp, barCount: day.b.length,
        previousStamp: input[i - 1]?.b.at(-1).stamp };
      const market = { day, bar, bars, feature, atr, broad, lastKnown };
      const marketForExecution = { day, bars, runtime };
      const context = reservedBuyWindow => createRuleContext({ config, clock, market,
        portfolio: ledger.snapshot(), pending, fee, state, runtime, reservedBuyWindow });

      let sold = false;
      let armTarget = null;
      let exitReason = null;
      const prices = trace ? { time: bar.stamp } : null;
      const preplanned = priority === 'buy_windows' ? ruleSet.planEntry(context(false)) : null;
      const reservedBuyWindow = priority === 'buy_windows' &&
        (pending || preplanned?.order.qty > 0 && !preplanned.miss);

      const beforeExit = ledger.snapshot();
      if (beforeExit.shares) {
        const exit = ruleSet.planExit(context(reservedBuyWindow));
        exitReason = exit.reason;
        if (exitReason) pending = null;
        if (exit.sell) {
          const { sellQty, limit, clipBasis, intent } = exit.sell;
          let fill = null;
          let reason = exitReason;
          const cageOK = execution.accepts({ side: 'sell', limit }, marketForExecution, execConfig);
          if (trace) orders.push({ side: 'sell', stamp, qty: sellQty, target: limit, risk: !!exitReason,
            suppressed: !!reservedBuyWindow && !exitReason, priceCageRejected: !cageOK && !exitReason, knownUntil: seen });
          let quantity = sellQty;
          if (intent?.type === 'market') {
            quantity = intent.qty;
            fill = execution.tryFill(assertOrderIntent({ side: 'sell', type: 'market', qty: quantity }),
              marketForExecution, execConfig);
            if (fill) reason = intent.reason;
            else block(stamp, 'risk_order_unfilled', { riskReason: intent.reason, qty: beforeExit.shares });
          } else if (cageOK && intent?.type === 'limit') {
            quantity = intent.qty;
            if (prices) prices.sell = limit;
            fill = execution.tryFill(assertOrderIntent({ side: 'sell', type: 'limit', qty: quantity, limit }),
              marketForExecution, execConfig);
            if (fill) reason = intent.reason;
          }
          if (fill) {
            const f = fee(fill.price, quantity, 'sell');
            assert(beforeExit.lastBuyDate < day.date);
            assert(fill.price > 0);
            const applied = ledger.applySell({ qty: quantity, price: fill.price, fee: f, clipBasis });
            trades.push({ side: 'sell', stamp, price: fill.price, qty: quantity, fee: f, target: limit,
              costBefore: applied.basis, net: applied.net, reason, lastBuyDate: beforeExit.lastBuyDate,
              fillWindowEnd: fill.bar.stamp, fillType: fill.fillType, knownUntil: seen });
            sold = true;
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
        if (!sold && !reservedBuyWindow && ledger.snapshot().lastBuyDay < i) armTarget = exit.trailingTarget;
      }

      if (!sold && !exitReason && !pending) {
        const planned = priority === 'buy_windows' ? preplanned : ruleSet.planEntry(context(reservedBuyWindow));
        if (planned) {
          const { order, miss } = planned;
          if (trace) orders.push(order);
          const cageOK = execution.accepts({ side: 'buy', limit: order.limit }, marketForExecution, execConfig);
          if (order.qty > 0 && !miss && cageOK) pending = order;
          else block(stamp, miss ? 'forced_missed_order' : !cageOK ? 'price_cage_rejected' : 'risk_budget', order);
        }
      }

      if (pending) {
        const resting = !execConfig.betaOpenOnly && !!(rules.betaRestBars || rules.betaRestIntrabar);
        if (prices) prices[pending.step > 0 ? 'add' : 'buy'] = pending.limit;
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
          trades.push({ ...pending, stamp, price: fill.price, fee: f, cashAfter: afterBuy.cash,
            sharesAfter: afterBuy.shares, fillWindowEnd: fill.bar.stamp, fillType: fill.fillType });
          pending = null;
        } else if (j >= pending.expires) {
          block(stamp, 'limit_or_liquidity', pending);
          pending = null;
        }
      }

      const beforeArm = ledger.snapshot();
      if (prices && armTarget !== null && beforeArm.lastBuyDay < i) prices.arm = armTarget;
      if (prices && Object.keys(prices).length > 1) priceWindows.push(prices);
      if (armTarget !== null && beforeArm.lastBuyDay < i && bar.c >= armTarget) {
        ruleSet.onArm({ dayIndex: i, price: bar.c, atr }, context(reservedBuyWindow));
        pending = null;
        if (trace) orders.push({ side: 'arm', stamp: bar.stamp, target: armTarget, qty: beforeArm.shares });
      }

      lastKnown = bar.c;
      ruleSet.onBarClose({ price: bar.c }, context(reservedBuyWindow));
      const value = ledger.mark(bar);
      const afterBar = ledger.snapshot();
      assert(afterBar.cash >= -1e-6 && afterBar.shares >= 0 && Number.isInteger(afterBar.shares));
      if (trace || j === day.b.length - 1) {
        const mark = { stamp: bar.stamp, equity: value, cash: afterBar.cash, shares: afterBar.shares, close: bar.c };
        if (trace) marks.push(mark);
        if (j === day.b.length - 1) daily.push(mark);
      }
    }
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
    clock: { dayIndex: end }, market: { day: input[end], feature: features[end], atr: input[end].atrBefore,
      broad: null, lastKnown: close }, portfolio: finalPortfolio, pending: null, fee: closeFee, state,
    runtime, reservedBuyWindow: false }));
  const summary = {
    id: config.label ?? 'beta',
    capital,
    from: input[start].date,
    to: input[end].date,
    net: equity - capital,
    liquidationNet: liquidation - capital,
    returnPct: 100 * (equity / capital - 1),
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
    pausedChecks: 0,
    cashBlocks: blocks.filter(entry => entry.reason === 'cash').length,
    capBlocks: blocks.filter(entry => entry.reason === 'risk_budget').length,
  };
  assert(Math.abs(summary.net - facts.realized - summary.unrealized) < 1e-6);
  assert(trades.every(trade => trade.side !== 'sell' || endDate(trade.stamp) > trade.lastBuyDate));
  return { config, summary, trades, cycles: facts.cycles, marks, daily, blocks, orders, priceWindows, accountStoppedAt: null };
}
