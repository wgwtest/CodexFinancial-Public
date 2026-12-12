import { createSettlement } from './settlement.mjs';
import { validQuantity } from '../../contracts/trading-policy.mjs';
// PortfolioLedger：唯一拥有现金、持仓、成本、已实现收益和交易周期事实的模块。
// 规则、撮合和统计都不得直接修改账本状态，只能通过下列方法提交事实。
export function createPortfolioLedger(capital) {
  const settlement = createSettlement();
  const state = {
    capital,
    cash: capital,
    shares: 0,
    cost: 0,
    realized: 0,
    fees: 0,
    priceSum: 0,
    lastBuy: null,
    lastBuyDate: null,
    lastBuyDay: -Infinity,
    lastExitDay: -Infinity,
    cycle: null,
    cycles: [],
    peak: capital,
    maxDD: 0,
    lowDD: 0,
    minCash: capital,
    maxShares: 0,
    maxDeployed: 0,
    exposureBars: 0,
    exposureSum: 0,
    nMarks: 0,
    worstFloating: 0,
    accountPeak: capital,
    accountGateLevel: capital,
  };

  /** 规则可见的只读快照；每次调用都返回新对象，避免规则持有可变账本。 */
  function snapshot() {
    const cycle = state.cycle;
    const sellableShares = settlement.available();
    return {
      sellableShares, lockedShares: state.shares - sellableShares,
      capital: state.capital,
      cash: state.cash,
      shares: state.shares,
      cost: state.cost,
      realized: state.realized,
      fees: state.fees,
      priceSum: state.priceSum,
      lastBuy: state.lastBuy,
      lastBuyDate: state.lastBuyDate,
      lastBuyDay: state.lastBuyDay,
      lastExitDay: state.lastExitDay,
      accountPeak: state.accountPeak,
      accountGateLevel: state.accountGateLevel,
      cycle: cycle ? {
        firstDay: cycle.firstDay,
        branch: cycle.branch,
        buys: cycle.buys,
        maxQty: cycle.maxQty,
        committed: cycle.committed,
        net: cycle.net,
        fees: cycle.fees,
        lastLot: cycle.lastLot ? { ...cycle.lastLot } : null,
      } : null,
    };
  }

  /** 应用当日公司行为，返回需要写入订单轨迹的事实。 */
  function applyCorporateAction(day, { dividendRetention, floorSplitShares }) {
    settlement.advance(day.date);
    const events = [];
    if (state.shares && day.dividend) {
      const netPerShare = day.dividend * (dividendRetention ?? .8);
      state.cash += state.shares * netPerShare;
      state.cost -= state.shares * netPerShare;
      state.priceSum -= state.shares * day.dividend;
      state.lastBuy -= day.dividend;
      if (state.cycle?.lastLot) {
        state.cycle.lastLot.cost -= state.cycle.lastLot.qty * netPerShare;
        state.cycle.lastLot.gross -= state.cycle.lastLot.qty * day.dividend;
      }
      events.push({ side: 'dividend', stamp: day.date + ' 09:30', qty: state.shares, amount: state.shares * netPerShare });
    }
    if (state.shares && day.splitRatio) {
      const oldQty = state.shares;
      const adjusted = settlement.split(day.splitRatio, floorSplitShares ? Math.floor : Math.round);
      state.shares = adjusted.shares;
      state.lastBuy /= day.splitRatio;
      if (state.cycle?.lastLot) {
        state.cycle.lastLot.qty = adjusted.last;
      }
      state.maxShares = Math.max(state.maxShares, state.shares);
      if (state.cycle) state.cycle.maxQty = Math.max(state.cycle.maxQty, state.shares);
      events.push({ side: 'split', stamp: day.date + ' 09:30', oldQty, newQty: state.shares, ratio: day.splitRatio });
    }
    return events;
  }

  /** 记入买入成交；首次买入时开启新的交易周期。 */
  function applyBuy({ qty, price, fee, dayIndex, date, branch }) {
    const debit = qty * price + fee;
    if (!validQuantity('buy', qty) || !Number.isFinite(debit) ||
        !(price > 0) || !(fee >= 0) || debit > state.cash + 1e-6) throw new Error('买入数量、金额或可用现金无效');
    settlement.buy(date, qty);
    const cycleOpened = !state.cycle;
    if (cycleOpened) {
      state.cycle = { firstDay: dayIndex, branch, net: 0, fees: 0, buys: 0, maxQty: 0, committed: 0, lastLot: null };
    }
    state.cash -= debit;
    state.shares += qty;
    state.cost += debit;
    state.priceSum += qty * price;
    state.cycle.buys++;
    state.cycle.lastLot = { qty, cost: debit, gross: qty * price };
    state.cycle.fees += fee;
    state.cycle.maxQty = Math.max(state.cycle.maxQty, state.shares);
    state.cycle.committed += debit;
    state.lastBuy = price;
    state.lastBuyDay = dayIndex;
    state.lastBuyDate = date;
    state.fees += fee;
    state.maxShares = Math.max(state.maxShares, state.shares);
    state.maxDeployed = Math.max(state.maxDeployed, state.cost);
    state.minCash = Math.min(state.minCash, state.cash);
    return { debit, cycleOpened };
  }

  /** 记入卖出成交；返回成本基准、净收益以及是否清仓或属于低成本批次裁剪。 */
  function applySell({ qty, price, fee, useLastLot = false }) {
    if (!Number.isInteger(qty) || qty <= 0 || qty > state.shares) throw new Error('卖出数量无效');
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(fee) || fee < 0) throw new Error('卖出价格或费用无效');
    const lot = state.cycle.lastLot;
    if (useLastLot && (!lot || qty > lot.qty)) throw new Error('卖出超过指定批次数量');
    const available = settlement.available();
    if (!validQuantity('sell', qty, available)) throw new Error('零股须一次卖出');
    const consumedLots = settlement.sell(qty, useLastLot);
    const clipBasis = useLastLot ? lot.cost * qty / lot.qty : 0;
    const basis = useLastLot ? clipBasis : qty / state.shares * state.cost;
    const proceeds = price * qty - fee;
    const net = proceeds - basis;
    state.cash += proceeds;
    state.fees += fee;
    state.realized += net;
    state.cycle.net += net;
    state.cycle.fees += fee;
    state.priceSum -= useLastLot
      ? state.cycle.lastLot.gross * qty / state.cycle.lastLot.qty
      : state.priceSum * qty / state.shares;
    state.shares -= qty;
    state.cost -= basis;
    const closed = state.shares === 0;
    const clip = !closed && useLastLot;
    // 均摊部分卖出后不再混用指定尾批成本。
    state.cycle.lastLot = clip && qty < lot.qty
      ? { qty: lot.qty - qty, gross: lot.gross * (lot.qty - qty) / lot.qty, cost: lot.cost - basis }
      : null;
    return { consumedLots, basis, proceeds, net, closed, clip, cycleNet: state.cycle.net };
  }

  /** 结束当前交易周期并写入周期记录，同时清空持仓成本事实。 */
  function closeCycle({ entryDate, exitDate, heldDays, reason }) {
    const cycle = state.cycle;
    state.cycles.push({
      entry: entryDate,
      exit: exitDate,
      heldDays,
      buys: cycle.buys,
      maxQty: cycle.maxQty,
      capitalCommitted: cycle.committed,
      net: cycle.net,
      fees: cycle.fees,
      reason,
      branch: cycle.branch,
    });
    state.cost = 0;
    state.priceSum = 0;
    state.lastBuy = null;
    state.lastBuyDate = null;
    state.cycle = null;
  }

  /** 清仓后记录最近退出日；账户风控基准另行提交。 */
  function markExitDay(dayIndex) {
    state.lastExitDay = dayIndex;
  }

  /** 亏损清仓后重置账户风控基准；resetPeak 表示同时重置账户权益峰值。 */
  function applyAccountGate({ resetPeak }) {
    state.accountGateLevel = state.cash;
    if (resetPeak) state.accountPeak = state.cash;
  }

  /** 按当前窗口收盘价更新权益、回撤和敞口统计，返回窗口权益。 */
  function mark(bar) {
    const value = state.cash + bar.c * state.shares;
    state.peak = Math.max(state.peak, value);
    state.accountPeak = Math.max(state.accountPeak, value);
    state.maxDD = Math.max(state.maxDD, 1 - value / state.peak);
    state.lowDD = Math.max(state.lowDD, 1 - (state.cash + state.shares * bar.l) / state.peak);
    if (state.shares) {
      state.exposureBars++;
      state.exposureSum += state.shares * bar.c;
      state.worstFloating = Math.max(state.worstFloating, state.cost - state.shares * bar.c);
    }
    state.nMarks++;
    return value;
  }

  /** 汇总结果所需的账本事实；不修改状态。 */
  function facts() {
    return {
      capital: state.capital,
      cash: state.cash,
      shares: state.shares,
      cost: state.cost,
      realized: state.realized,
      fees: state.fees,
      priceSum: state.priceSum,
      cycles: state.cycles,
      cycle: state.cycle ? { firstDay: state.cycle.firstDay, net: state.cycle.net } : null,
      peak: state.peak,
      maxDD: state.maxDD,
      lowDD: state.lowDD,
      minCash: state.minCash,
      maxShares: state.maxShares,
      maxDeployed: state.maxDeployed,
      exposureBars: state.exposureBars,
      exposureSum: state.exposureSum,
      nMarks: state.nMarks,
      worstFloating: state.worstFloating,
    };
  }

  return {
    snapshot, applyCorporateAction, applyBuy, applySell, closeCycle,
    markExitDay, applyAccountGate, mark, facts,
  };
}
