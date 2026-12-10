import assert from 'node:assert/strict';
import {cents, ceil, exitPrice} from './pricing.mjs';
import * as exchange from './execution.mjs';
import {ladderRules} from './ladder-rules.mjs';

const endDate = stamp => stamp.slice(0, 10);
const starts = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];

export function runCandidate(series, {capital, start = 0, end = series.length - 1, trace = true}, parameters = {}, {rules = ladderRules, execution = exchange} = {}) {
  const {makeFees, fillLimit, acceptsLimit, marketSale} = execution;
  const cfg = {...rules.defaults, ...execution.defaults, ...parameters};
  const features = rules.marketFeatures(series, cfg);
  const schedule = new Map(cfg.betaSlots.map(slot => [slot + cfg.delay, slot]));
  let cash = capital, shares = 0, cost = 0, realized = 0, fees = 0, priceSum = 0;
  let lastBuy = null, lastBuyDate = null, lastBuyDay = -Infinity, lastExitDay = -Infinity;
  let cycle = null, cooldownUntil = -Infinity, lossReentry = false, equityReentry = false;
  let peak = capital, maxDD = 0, lowDD = 0, minCash = capital, maxShares = 0, maxDeployed = 0;
  let exposureBars = 0, exposureSum = 0, nMarks = 0, worstFloating = 0;
  let accountPeak = capital, accountGateLevel = capital;
  const trades = [], daily = [], marks = [], cycles = [], orders = [], blocks = [];
  const block = (stamp, reason, detail = {}) => { if (trace) blocks.push({stamp, reason, ...detail}); };

  for (let i = start; i <= end; i++) {
    const day = series[i];
    const feature = features[i];
    const atr = day.atrBefore;
    const broad = day.betaContext?.[cfg.betaMarketProxy ?? 'mixed'];
    const benchmarkOK = rules.benchmarkAllows(cfg, feature, broad);
    const trend = feature.riskTrend;
    const repaired = !!trend && trend.rising && feature.fastAvg >= trend.average;
    const strictRecovery = repaired && day.reference >= trend.shortTop - (cfg.betaRearmTopATR ?? 1) * atr;
    const calcFee = makeFees(cfg, day.date);
    let pending = null, lastKnown = day.reference;
    if (shares && day.dividend) {
      const netPerShare = day.dividend * (cfg.dividendRetention ?? .8);
      cash += shares * netPerShare;
      cost -= shares * netPerShare;
      priceSum -= shares * day.dividend;
      lastBuy -= day.dividend;
      cycle.peakClose -= day.dividend;
      if (cycle.lastLot) {
        cycle.lastLot.cost -= cycle.lastLot.qty * netPerShare;
        cycle.lastLot.gross -= cycle.lastLot.qty * day.dividend;
      }
      if (trace) orders.push({side: 'dividend', stamp: day.date + ' 09:30', qty: shares, amount: shares * netPerShare});
    }
    if (shares && day.splitRatio) {
      const oldQty = shares;
      shares = (cfg.floorSplitShares ? Math.floor : Math.round)(shares * day.splitRatio);
      lastBuy /= day.splitRatio;
      cycle.peakClose /= day.splitRatio;
      if (cycle.lastLot) cycle.lastLot.qty = Math.min(shares, Math.round(cycle.lastLot.qty * day.splitRatio));
      maxShares = Math.max(maxShares, shares);
      cycle.maxQty = Math.max(cycle.maxQty, shares);
      if (trace) orders.push({side: 'split', stamp: day.date + ' 09:30', oldQty, newQty: shares, ratio: day.splitRatio});
    }
    const rearm = cfg.betaEquityReentry === 'monthly' ? strictRecovery :
      cfg.betaEquityReentry === 'rising' ? repaired :
      cfg.betaEquityReentry === 'trend' ? feature.slowRising : true;
    if (equityReentry && i > cooldownUntil && feature.reboundDay && rearm) {
      equityReentry = false;
    }
    if (lossReentry && !equityReentry && i > cooldownUntil && (cfg.betaReentry === 'cooldown' ||
      cfg.betaReentry === 'reclaim' && feature.reboundDay || cfg.betaReentry === 'trend' && feature.reboundDay && feature.slowRising)) {
      lossReentry = false;
    }
    for (let j = 0; j < day.b.length; j++) {
      const b = day.b[j];
      const exec = cfg.fineExecution && b.fine ? b.fine : [b];
      const seen = j ? day.b[j - 1].stamp : series[i - 1]?.b.at(-1).stamp ?? null;
      const stamp = day.date + ' ' + starts[j];
      let sold = false;
      let armTarget = null;
      const slot = schedule.get(j);
      const prepareBuy = () => rules.planBuy({
        cfg, day: {date:day.date, open:slot>0?day.open:undefined, reference:day.reference, atrBefore:atr}, feature, atr, i, j, slot, stamp,
        pending, cycle, shares, cash, cost, atSignal: day.b.slice(0,slot), barCount: day.b.length,
        previousStamp: series[i - 1]?.b.at(-1).stamp, lastExitDay, lastBuy, lastBuyDay,
        cooldownUntil, lossReentry, benchmarkOK, trend, repaired, strictRecovery, calcFee,
      });
      const preplanned = cfg.betaExecutionPriority === 'buy_windows' ? prepareBuy() : null;
      const reservedBuyWindow = cfg.betaExecutionPriority === 'buy_windows' &&
        (pending || preplanned?.order.qty > 0 && !preplanned.miss);
      if (shares) {
        const {age, breakeven, exitStyle, target, trailingTarget, reason: exitReason} = rules.assessExit({
          cfg, feature, atr, i, cycle, shares, cash, cost, capital,
          lastKnown, accountPeak, accountGateLevel, broad, calcFee,
        });
        cycle.exitReason = exitReason;
        if (cycle.exitReason) pending = null;
        if (lastBuyDay < i) {
          let {sellQty, limit, clipBasis, intent} = rules.planSell({
            cfg, cycle, shares, reason: exitReason, reservedBuyWindow, exitStyle,
            target, breakeven, atr, lastKnown, calcFee,
          });
          let fill = null;
          let reason = exitReason;
          const cageOK = acceptsLimit(day, cfg, 'sell', Math.max(cents(day.reference * .9), limit), exec[0].o);
          if (trace) orders.push({side: 'sell', stamp, qty: sellQty, target: limit, risk: !!cycle.exitReason,
            suppressed: !!reservedBuyWindow && !cycle.exitReason, priceCageRejected: !cageOK && !cycle.exitReason, knownUntil: seen});
          if (intent?.type === 'market') {
            sellQty = intent.qty;
            fill = marketSale(exec, day, cfg, sellQty);
            if (fill) reason = intent.reason;
            else block(stamp, 'risk_order_unfilled', {riskReason:intent.reason, qty: shares});
          } else if (cageOK && intent?.type === 'limit') {
            sellQty = intent.qty;
            fill = fillLimit(exec, day, cfg, 'sell', limit, sellQty, false);
            if (fill) reason = intent.reason;
          }
          if (fill) {
            const f = calcFee(fill.price, sellQty, 'sell');
            const basis = clipBasis || sellQty / shares * cost;
            const proceeds = fill.price * sellQty - f;
            const net = proceeds - basis;
            assert(lastBuyDate < day.date);
            assert(fill.price > 0);
            trades.push({side: 'sell', stamp, price: fill.price, qty: sellQty, fee: f, target: limit,
              costBefore: basis, net, reason, lastBuyDate, fillWindowEnd: fill.bar.stamp, fillType: fill.fillType, knownUntil: seen});
            cash += proceeds;
            fees += f;
            realized += net;
            cycle.net += net;
            cycle.fees += f;
            priceSum -= clipBasis ? cycle.lastLot.gross * sellQty / cycle.lastLot.qty : priceSum * sellQty / shares;
            shares -= sellQty;
            cost -= basis;
            sold = true;
            pending = null;
            if (shares === 0) {
              cycles.push({entry: series[cycle.firstDay].date, exit: day.date, heldDays: age, buys: cycle.buys,
                maxQty: cycle.maxQty, capitalCommitted: cycle.committed, net: cycle.net, fees: cycle.fees, reason, branch: cycle.branch});
              if (cycle.net < 0 && reason !== 'basket_target' || reason === 'loss_exit' || reason === 'account_loss_exit') {
                cooldownUntil = i + cfg.betaCooldown;
                lossReentry = true;
                accountGateLevel = cash;
                if (reason === 'account_loss_exit') {
                  accountPeak = cash;
                  if (cfg.betaEquityCooldown) {
                    cooldownUntil = i + Math.max(cfg.betaCooldown, cfg.betaEquityCooldown);
                    equityReentry = true;
                  }
                }
              }
              cost = 0;
              priceSum = 0;
              lastBuy = null;
              lastBuyDate = null;
              lastExitDay = i;
              cycle = null;
            } else if (clipBasis) {
              cycle.clipCount++;
              cycle.lastLot = null;
              if (cfg.betaClipRefill) cycle.stage--;
            } else {
              cycle.tailSince = i;
              cycle.peakAtArm = fill.price;
              cycle.atrAtArm = atr;
              cycle.peakClose = fill.price;
            }
          }
        }
        if (!sold && !reservedBuyWindow && lastBuyDay < i) armTarget = trailingTarget;
      }

      if (!sold && !cycle?.exitReason && !pending) {
        const planned = cfg.betaExecutionPriority === 'buy_windows' ? preplanned : prepareBuy();
        if (planned) {
          const {order, miss} = planned;
          if (trace) orders.push(order);
          const cageOK = acceptsLimit(day, cfg, 'buy', order.limit, exec[0].o);
          if (order.qty > 0 && !miss && cageOK) pending = order;
          else block(stamp, miss ? 'forced_missed_order' : !cageOK ? 'price_cage_rejected' : 'risk_budget', order);
        }
      }

      if (pending) {
        const fill = fillLimit(exec, day, cfg, 'buy', pending.limit, pending.qty,
          !cfg.betaOpenOnly && !!(cfg.betaRestBars || cfg.betaRestIntrabar));
        if (fill) {
          const qty = pending.qty;
          const f = calcFee(fill.price, qty, 'buy');
          const debit = qty * fill.price + f;
          assert(debit <= cash + 1e-6);
          assert(qty % 100 === 0 && qty > 0);
          assert(fill.bar.stamp > pending.signalAt);
          if (!cycle) {
            cycle = {firstDay: i, allocatedEquity: cash, volScale: pending.volScale, net: 0, fees: 0,
              buys: 0, stage: 0, clipCount: 0, lastLot: null, maxQty: 0, committed: 0, branch: pending.branch,
              tailSince: null, exitReason: null, peakClose: fill.price, peakAtArm: 0, atrAtArm: 0};
          }
          cash -= debit;
          shares += qty;
          cost += debit;
          priceSum += qty * fill.price;
          cycle.buys++;
          cycle.stage++;
          cycle.lastLot = {qty, cost: debit, gross: qty * fill.price};
          cycle.fees += f;
          cycle.maxQty = Math.max(cycle.maxQty, shares);
          cycle.committed += debit;
          lastBuy = fill.price;
          lastBuyDay = i;
          lastBuyDate = day.date;
          fees += f;
          maxShares = Math.max(maxShares, shares);
          maxDeployed = Math.max(maxDeployed, cost);
          minCash = Math.min(minCash, cash);
          trades.push({...pending, stamp, price: fill.price, fee: f, cashAfter: cash, sharesAfter: shares,
            fillWindowEnd: fill.bar.stamp, fillType: fill.fillType});
          pending = null;
        } else if (j >= pending.expires) {
          block(stamp, 'limit_or_liquidity', pending);
          pending = null;
        }
      }

      if (armTarget !== null && lastBuyDay < i && b.c >= armTarget) {
        cycle.tailSince = i;
        cycle.peakAtArm = b.c;
        cycle.atrAtArm = atr;
        cycle.peakClose = b.c;
        pending = null;
        if (trace) orders.push({side: 'arm', stamp: b.stamp, target: armTarget, qty: shares});
      }
      lastKnown = b.c;
      if (cycle) cycle.peakClose = Math.max(cycle.peakClose, b.c);
      const value = cash + b.c * shares;
      peak = Math.max(peak, value);
      accountPeak = Math.max(accountPeak, value);
      maxDD = Math.max(maxDD, 1 - value / peak);
      lowDD = Math.max(lowDD, 1 - (cash + shares * b.l) / peak);
      if (shares) {
        exposureBars++;
        exposureSum += shares * b.c;
        worstFloating = Math.max(worstFloating, cost - shares * b.c);
      }
      assert(cash >= -1e-6 && shares >= 0 && Number.isInteger(shares));
      nMarks++;
      if (trace || j === day.b.length - 1) {
        const mark = {stamp: b.stamp, equity: value, cash, shares, close: b.c};
        if (trace) marks.push(mark);
        if (j === day.b.length - 1) daily.push(mark);
      }
    }
  }

  const close = series[end].close;
  const calcFee = makeFees(cfg, series[end].date);
  const equity = cash + shares * close;
  const liq = shares ? cash + shares * (close - cfg.slip) - calcFee(close - cfg.slip, shares, 'sell') : cash;
  const breakeven = shares ? exitPrice(Math.max(0, cost - cycle.net), shares, 0, calcFee) : null;
  const summary = {
    id: cfg.id ?? 'beta', capital, from: series[start].date, to: series[end].date, net: equity - capital, liquidationNet: liq - capital,
    returnPct: 100 * (equity / capital - 1), cash, shares, fees, realized, unrealized: shares * close - cost,
    average: shares ? priceSum / shares : null, breakeven,
    target: shares ? ceil(breakeven + Math.max(cfg.betaTakeATR * series[end].atrBefore, cfg.betaTakePct * breakeven)) : null,
    maxDDPct: maxDD * 100, lowBoundDDPct: lowDD * 100, maxShares, maxDeployed, minCash,
    exposedFraction: exposureBars / nMarks, meanExposure: exposureSum / nMarks, worstCycleFloatingLoss: worstFloating,
    closedCycles: cycles.length, profitableCycles: cycles.filter(c => c.net > 0).length, lossCycles: cycles.filter(c => c.net < 0).length,
    longestClosedDays: Math.max(0, ...cycles.map(c => c.heldDays)), openHeldDays: cycle ? end - cycle.firstDay : 0,
    buys: trades.filter(t => t.side === 'buy').length, pausedChecks: 0,
    cashBlocks: blocks.filter(b => b.reason === 'cash').length, capBlocks: blocks.filter(b => b.reason === 'risk_budget').length,
  };
  assert(Math.abs(summary.net - realized - summary.unrealized) < 1e-6);
  assert(trades.every(trade => trade.side !== 'sell' || endDate(trade.stamp) > trade.lastBuyDate));
  return {config: cfg, summary, trades, cycles, marks, daily, blocks, orders, accountStoppedAt: null};
}
