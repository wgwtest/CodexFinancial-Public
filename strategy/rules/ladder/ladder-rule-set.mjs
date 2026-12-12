// 阶梯规则适配器：把稳定上下文转换为订单意图。
// 只依赖规则合同与纯计算工具，不导入引擎、撮合、应用服务或任何 IO。
import { ceil, exitPrice, lot, roundedDown } from '../../../shared/pricing.mjs';
import { RULE_SET_SCHEMA } from '../../contracts/rule-set.mjs';
import { parameters, defaults } from './parameters.mjs';

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

// 每次运行独立维护历史。特征在日初读取，收盘后才接收当日完整数据。
function createFeatures(config) {
  const rules = config.rules;
  const riskLen = rules.betaRiskTrendLen ?? 0;
  const breakoutLength = rules.betaBreakoutDays ?? 5;
  const retestAge = rules.betaRetestAge ?? 5;
  const lookback = Math.max(rules.betaSlowLen + 6, rules.betaLookback + 3, breakoutLength + retestAge + 4, riskLen + 6, 22);
  const history = [];
  function open(day) {
    if (day.dividend || day.splitRatio) {
      const adjust = value => Math.max(.01, (value - (day.dividend ?? 0)) / (day.splitRatio ?? 1));
      for (const candle of history) {
        candle.close = adjust(candle.close);
        candle.low = adjust(candle.low);
        candle.high = adjust(candle.high);
        candle.atr /= day.splitRatio ?? 1;
      }
    }
    const recent = history.slice(-rules.betaLookback);
    const lastFive = history.slice(-5).map(d => d.close);
    const fastAvg = mean(lastFive);
    const slow = history.slice(-rules.betaSlowLen).map(d => d.close);
    const priorSlow = history.slice(-rules.betaSlowLen - 5, -5).map(d => d.close);
    const slowAvg = mean(slow);
    const previousSlow = mean(priorSlow);
    let retestAnchor = null;
    for (let k = 1; k <= retestAge && history.length >= k + breakoutLength; k++) {
      const of = history.length - k;
      const origin = history[of];
      const resistance = Math.max(...history.slice(of - breakoutLength, of).map(d => d.high));
      if (origin.close >= resistance + .05 * origin.atr) {
        retestAnchor = resistance;
        break;
      }
    }
    let riskTrend = null;
    if (riskLen && history.length >= riskLen + 5) {
      const current = history.slice(-riskLen);
      const past = history.slice(-riskLen - 5, -5);
      const avg = mean(current.map(d => d.close));
      const priorAvg = mean(past.map(d => d.close));
      const shortTop = Math.max(...history.slice(-10).map(d => d.high));
      riskTrend = { average: avg, rising: avg >= priorAvg, shortTop };
    }
    const values = {
      warm: recent.length === rules.betaLookback,
      slowWarm: slow.length === rules.betaSlowLen && priorSlow.length === rules.betaSlowLen,
      average: mean(recent.map(d => d.close)),
      high: Math.max(...recent.map(d => d.high)),
      support: Math.min(...recent.slice(-5).map(d => d.low)),
      trough: Math.min(...recent.map(d => d.low)),
      lastClose: history.at(-1)?.close ?? day.reference,
      close3: history.at(-3)?.close ?? day.reference,
      dayChange5: history.at(-6) ? day.reference / history.at(-6).close - 1 : 0,
      fastAvg,
      slowAvg,
      slowRising: slowAvg >= previousSlow,
      reboundDay: lastFive.length === 5 && lastFive.at(-1) > fastAvg && lastFive.at(-1) > lastFive.at(-3),
      priorFiveHigh: Math.max(...history.slice(-breakoutLength).map(d => d.high)),
      retestAnchor,
      riskTrend,
      priorCount: history.length,
    };
    return values;
  }
  function close(day) {
    history.push({ close: day.close, low: Math.min(...day.b.map(b => b.l)), high: Math.max(...day.b.map(b => b.h)), atr: day.atrBefore });
    if (history.length > lookback) history.shift();
  }
  return { open, close };
}

function entrySignal(rules, feature, day, preceding) {
  if (rules.betaEntry === 'regimeSwitch') {
    const trending = feature.slowWarm && feature.slowRising &&
      feature.fastAvg >= feature.slowAvg * (1 + (rules.betaTrendPremium ?? 0));
    const branch = trending ? 'trend' : 'counter';
    const allowed = trending ? rules.betaTrendSlots : rules.betaCounterSlots;
    if (allowed && !allowed.includes(preceding.length)) return null;
    const branchSignal = entrySignal({
      ...rules,
      betaEntry: trending ? rules.betaTrendEntry ?? 'breakout' : rules.betaCounterEntry ?? 'supportTurn',
      betaRegime: trending ? 'none' : rules.betaCounterRegime ?? 'none',
      betaDepthATR: trending ? rules.betaDepthATR : rules.betaCounterDepth ?? rules.betaDepthATR,
    }, feature, day, preceding);
    return branchSignal ? { ...branchSignal, branch } : null;
  }
  const atr = day.atrBefore;
  if (rules.betaEntry === 'priorBand') {
    if (!feature.warm) return null;
    if (rules.betaRegime === 'trend' && !(feature.slowWarm && feature.slowRising && feature.fastAvg >= feature.slowAvg)) return null;
    if (rules.betaRegime === 'stable' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg * (1 - rules.betaTrendTolerance))) return null;
    if (rules.betaRegime === 'reclaim' && !feature.reboundDay) return null;
    const buyLimit = day.reference - rules.betaDepthATR * atr;
    const cap = rules.betaBandType === 'support' ? feature.support + (rules.betaSupportBuffer ?? .4) * atr :
      rules.betaBandType === 'retest' ? feature.retestAnchor === null ? -Infinity : feature.retestAnchor + .25 * atr : Infinity;
    const p = roundedDown(Math.min(buyLimit, cap));
    if (p <= day.reference * (1 - (rules.betaBandMaxGap ?? .08)) || p <= 0) return null;
    return { p, limit: p, branch: 'default' };
  }
  const latest = preceding.at(-1);
  const prev = preceding.at(-2);
  if (!latest || !prev || !feature.warm) return null;
  const p = latest.c;
  const low = Math.min(...preceding.map(b => b.l));
  const recovering = p > prev.c && p - low >= rules.betaLiftATR * atr;
  const sharpFall = Math.max(day.reference, feature.close3) - p >= rules.betaShockATR * atr;
  const discount = Math.max(feature.average, day.reference) - Math.min(p, low);
  const regime = rules.betaRegime;
  if (regime === 'trend' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg && feature.slowRising)) return null;
  if (regime === 'stable' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg * (1 - rules.betaTrendTolerance))) return null;
  if (regime === 'reclaim' && !(feature.reboundDay || feature.slowWarm && feature.fastAvg >= feature.slowAvg)) return null;
  if (regime === 'volatility' && atr / p > rules.betaAtrCeiling) return null;
  const threshold = rules.betaDepthATR * atr;
  let signal = false;
  switch (rules.betaEntry) {
    case 'washout':
      signal = discount >= threshold && recovering && !sharpFall && p <= feature.average + .35 * atr;
      break;
    case 'closePullback':
      signal = p <= feature.average - threshold && p > prev.c && !sharpFall;
      break;
    case 'supportTurn':
      signal = low <= feature.support + .1 * atr && p > feature.support && recovering && !sharpFall;
      break;
    case 'dayDip':
      signal = p <= day.reference - threshold && !sharpFall;
      break;
    case 'gapReclaim':
      signal = day.open < day.reference - threshold && recovering && p > day.open && p <= day.reference;
      break;
    case 'breakout':
      signal = feature.slowWarm && feature.slowRising && p >= feature.priorFiveHigh + threshold &&
        p <= feature.priorFiveHigh + (rules.betaDepthATR + (rules.betaBreakoutCeiling ?? .75)) * atr && latest.c >= prev.c;
      break;
    case 'breakoutRetest':
      signal = feature.retestAnchor !== null && recovering && !sharpFall &&
        p >= feature.retestAnchor - .16 * atr && p <= feature.retestAnchor + threshold &&
        low <= feature.retestAnchor + .25 * atr;
      break;
    default:
      throw new Error(`Unsupported entry rule ${rules.betaEntry}`);
  }
  return signal ? { p, atr, low, recovering, feature, branch: 'default' } : null;
}

function benchmarkAllows(rules, feature, benchmark) {
  if (!rules.betaMarketGate || rules.betaMarketGate === 'pass') return true;
  if (!benchmark) return false;
  const { d3, d5, d15 } = benchmark;
  const relative = feature.dayChange5 - d5;
  const tolerance = rules.betaMarketTolerance ?? .025;
  switch (rules.betaMarketGate) {
    case 'benign':
      return d15 >= -tolerance || d5 > 0;
    case 'strength':
      return d15 >= -tolerance && d5 > 0;
    case 'relative':
      return d15 >= -2 * tolerance && relative >= -tolerance;
    case 'relief':
      return d3 > 0 && (d15 < tolerance || d5 > 0);
    case 'dislocation':
      return d5 > 0 && relative <= -tolerance && relative >= -4 * tolerance;
    default:
      throw new Error(`Unsupported market gate ${rules.betaMarketGate}`);
  }
}

/** 规则自有状态：与账本事实分离，只保存策略判断所需的进度。 */
function createState() {
  return {
    cycle: null,
    cooldownUntil: -Infinity,
    lossReentry: false,
    equityReentry: false,
  };
}

function executionPriority(config) {
  return config.rules.betaExecutionPriority === 'buy_windows' ? 'buy_windows' : 'sell_first';
}

/** 窗口调度：把规则声明的信号窗口映射到实际下单窗口序号。 */
function schedule(config) {
  const delay = config.execution.delay ?? 0;
  return new Map(config.rules.betaSlots.map(slot => [slot + delay, slot]));
}

function marketView(context) {
  const { market, clock } = context;
  const trend = market.feature.riskTrend;
  const repaired = !!trend && trend.rising && market.feature.fastAvg >= trend.average;
  const strictRecovery = repaired &&
    market.day.reference >= trend.shortTop - (context.config.rules.betaRearmTopATR ?? 1) * market.atr;
  return { trend, repaired, strictRecovery, benchmarkOK: benchmarkAllows(context.config.rules, market.feature,
    market.day.benchmarks?.[context.config.rules.betaMarketProxy ?? 'mixed']) };
}

/** 交易日开始：更新再入场许可，不产生订单。 */
function onDay(context) {
  const { config, clock, market, state } = context;
  const { trend, repaired, strictRecovery } = marketView(context);
  const rearm = config.risk.betaEquityReentry === 'monthly' ? strictRecovery :
    config.risk.betaEquityReentry === 'rising' ? repaired :
    config.risk.betaEquityReentry === 'trend' ? market.feature.slowRising : true;
  if (state.equityReentry && clock.dayIndex > state.cooldownUntil && market.feature.reboundDay && rearm) {
    state.equityReentry = false;
  }
  if (state.lossReentry && !state.equityReentry && clock.dayIndex > state.cooldownUntil &&
    (config.risk.betaReentry === 'cooldown' || config.risk.betaReentry === 'reclaim' && market.feature.reboundDay ||
      config.risk.betaReentry === 'trend' && market.feature.reboundDay && market.feature.slowRising)) {
    state.lossReentry = false;
  }
  return { trend, repaired, strictRecovery };
}

/** 公司行为后调整规则自有的周期峰值；账本事实由引擎提交。 */
function onCorporateAction(action, context) {
  const cycle = context.state.cycle;
  if (!cycle) return;
  if (action.dividend) cycle.peakClose -= action.dividend;
  if (action.splitRatio) cycle.peakClose /= action.splitRatio;
}

/** 评估退出并规划卖出意图；未到可卖日时只返回退出原因。 */
function planExit(context) {
  const { config, clock, market, portfolio, state, fee, reservedBuyWindow } = context;
  const { rules, risk } = config;
  const feature = market.feature;
  const atr = market.atr;
  const cycle = state.cycle;
  const ledgerCycle = portfolio.cycle;
  const shares = portfolio.shares;
  const age = clock.dayIndex - ledgerCycle.firstDay;
  const equityKnown = portfolio.cash + shares * market.lastKnown;
  const targetBasis = Math.max(0, portfolio.cost - ledgerCycle.net);
  const breakeven = exitPrice(targetBasis, shares, 0, fee);
  const counter = ledgerCycle.branch === 'counter';
  const exitStyle = counter ? risk.betaCounterExit ?? risk.betaExit : risk.betaExit;
  const takeATR = counter ? risk.betaCounterTakeATR ?? risk.betaTakeATR : risk.betaTakeATR;
  const fade = risk.betaTargetFadeDays ? Math.max(risk.betaTargetFadeFloor ?? .25, 1 - age / risk.betaTargetFadeDays) : 1;
  const target = ceil(breakeven + fade * Math.max(takeATR * atr, risk.betaTakePct * breakeven));
  const maxHold = counter ? risk.betaCounterMaxHold ?? risk.betaMaxHold : risk.betaMaxHold;
  const stopPct = counter ? risk.betaCounterStop ?? risk.betaStopPct : risk.betaStopPct;
  let reason = cycle.exitReason;
  if (!reason) {
    const damage = market.lastKnown * shares < portfolio.cost * (1 - stopPct);
    const decaying = feature.slowWarm && (!feature.slowRising || market.lastKnown < feature.slowAvg * .97);
    const hitStop = risk.betaRiskMode === 'always' ? damage :
      risk.betaRiskMode === 'decay' ? damage && decaying : damage && market.lastKnown < feature.trough;
    if (risk.betaAccountDrawdown && portfolio.accountPeak - equityKnown >= risk.betaAccountDrawdown * portfolio.accountGateLevel) {
      reason = 'account_loss_exit';
    } else if (age >= maxHold) {
      reason = 'time_exit';
    } else if (risk.betaMarketRisk && market.day.benchmarks?.[config.rules.betaMarketProxy ?? 'mixed']?.d15 < -risk.betaMarketRisk &&
      age >= risk.betaDamageMinAge && market.lastKnown * shares < portfolio.cost * .96) {
      reason = 'loss_exit';
    } else if (age >= risk.betaDamageMinAge && hitStop ||
      risk.betaHardCycleCash && portfolio.cost - shares * market.lastKnown >= portfolio.capital * risk.betaHardCycleCash) {
      reason = 'loss_exit';
    } else if (cycle.tailSince !== null &&
      (market.lastKnown <= Math.max(risk.betaProtectTail ? breakeven : 0, cycle.peakClose - risk.betaTrailATR * atr) ||
        clock.dayIndex - cycle.tailSince >= risk.betaTailDays)) {
      reason = 'trail_exit';
    }
  }
  cycle.exitReason = reason;
  const trigger = exitStyle === 'trail' && cycle.tailSince === null && !reason
    ? { key: 'arm', price: target, matches: close => close >= target } : null;
  if (portfolio.lastBuyDay >= clock.dayIndex) return { age, reason, trigger: null, sell: null };

  const tailTarget = ceil(Math.max(breakeven, cycle.peakAtArm) + risk.betaTailCapATR * cycle.atrAtArm);
  let sellQty = shares;
  let limit = cycle.tailSince !== null ? tailTarget : target;
  let useLastLot = false;
  if (!reason && !reservedBuyWindow && exitStyle === 'clip' && ledgerCycle.lastLot && cycle.stage > 1 &&
    cycle.clipCount < (risk.betaClipMax ?? 1)) {
    const clipQty = Math.min(lot(shares - 100), lot(ledgerCycle.lastLot.qty * (risk.betaClipFraction ?? 1)));
    if (clipQty > 0) {
      const lotCost = ledgerCycle.lastLot.cost * clipQty / ledgerCycle.lastLot.qty;
      const fair = exitPrice(lotCost, clipQty, 0, fee);
      const clipLimit = ceil(fair + (risk.betaClipATR ?? .8) * atr);
      if (target - clipLimit > (risk.betaClipSeparation ?? .8) * atr && market.lastKnown < breakeven - .2 * atr) {
        sellQty = clipQty;
        limit = clipLimit;
        useLastLot = true;
      }
    }
  }
  let intent = null;
  if (reason) {
    intent = { type: 'market', qty: shares, reason };
  } else if (!reservedBuyWindow && cycle.tailSince === null && exitStyle !== 'trail') {
    const qty = exitStyle === 'split' && shares >= 200
      ? Math.max(100, Math.min(lot(shares - 100), lot(shares * risk.betaLockedFrac)))
      : sellQty;
    intent = { type: 'limit', qty, reason: useLastLot ? 'clip_low_cost_lot' : qty < shares ? 'profit_partial' : 'basket_target' };
  } else if (!reservedBuyWindow && cycle.tailSince !== null && risk.betaTailCapATR > 0) {
    intent = { type: 'limit', qty: shares, reason: 'profit_limit' };
  }
  return { age, reason, trigger, sell: { limit, useLastLot, intent } };
}

/** 规划买入意图；返回 null 表示本窗口不产生买入计划。 */
function planEntry(context) {
  const { config, clock, market, portfolio, pending, state } = context;
  const { rules, risk } = config;
  const { slot } = clock;
  const cycle = state.cycle;
  if (slot === undefined || clock.dayIndex <= portfolio.lastExitDay || pending ||
    cycle?.exitReason || cycle?.tailSince != null) return null;
  const { trend, repaired, strictRecovery, benchmarkOK } = marketView(context);
  const feature = market.feature;
  const atr = market.atr;
  const shares = portfolio.shares;
  if (!benchmarkOK && (!shares || rules.betaMarketGateAdds)) return null;
  if (rules.betaLongGate && (!shares || rules.betaLongGateAdds)) {
    const mild = !!trend && feature.fastAvg >= trend.average * (1 - (rules.betaLongGap ?? .04));
    if (!(rules.betaLongGate === 'mild' ? mild : rules.betaLongGate === 'repair' ? repaired : strictRecovery)) return null;
  }
  const day = { date: market.day.date, open: slot > 0 ? market.day.open : undefined, reference: market.day.reference, atrBefore: atr };
  const atSignal = market.day.b.slice(0, slot);
  const signalAt = atSignal.at(-1)?.stamp ?? clock.previousStamp;
  if (!signalAt) return null;
  const p = atSignal.at(-1)?.c ?? day.reference;
  let plan = null;
  if (!shares && !state.lossReentry && clock.dayIndex > state.cooldownUntil) {
    const entry = entrySignal(rules, feature, day, atSignal);
    if (entry) plan = { step: 0, signalAt, observation: entry.p, slot, threshold: entry.limit ?? null, branch: entry.branch };
  } else if (shares && cycle.stage < rules.betaWeights.length &&
    clock.dayIndex - portfolio.lastBuyDay >= rules.betaAddSpacing &&
    clock.dayIndex - portfolio.cycle.firstDay <= rules.betaAddDeadline) {
    const drop = Math.max(portfolio.lastBuy * rules.betaAddPct, atr * rules.betaAddATR);
    const addThreshold = roundedDown(portfolio.lastBuy - drop);
    const intradayLow = Math.min(...atSignal.map(bar => bar.l));
    const recovering = p > atSignal.at(-2)?.c && p - intradayLow >= rules.betaLiftATR * atr;
    const stable = Math.max(day.reference, feature.close3) - p < rules.betaShockATR * atr;
    let confirmed = p <= addThreshold && stable;
    if (rules.betaAddMode === 'recover' || rules.betaAddMode === 'feasible') confirmed = confirmed && recovering;
    if (rules.betaAddMode === 'reclaim') confirmed = confirmed && recovering && feature.reboundDay;
    if (rules.betaAddMode === 'priorBand') confirmed = slot === 0 && (feature.reboundDay || rules.betaBandUnconfirmedAdd) && stable;
    if (confirmed) plan = { step: cycle.stage, signalAt, observation: p, slot, threshold: addThreshold, branch: portfolio.cycle.branch };
  }
  if (!plan) return null;
  const limit = ceil(Math.min(plan.observation + Math.max(.03, rules.betaEntryBufferATR * atr),
    plan.threshold ?? Infinity, market.day.policy.upper));
  return sizeOrder(context, plan, limit);
}

function sizeOrder(context, plan, limit) {
  const { market: { feature, atr, day }, portfolio: { shares, cash, cost }, state: { cycle } } = context;
  const { config: { rules, risk }, clock, fee, runtime } = context;
  const weakTrend = rules.betaWeakTrendScale && feature.slowWarm && !feature.slowRising &&
    feature.fastAvg < feature.slowAvg * (1 - (rules.betaWeakTrendThreshold ?? .04));
  const volSize = rules.betaVolTarget
    ? Math.max(rules.betaVolScaleFloor ?? .5, Math.min(rules.betaVolScaleCap ?? 1.25, rules.betaVolTarget * limit / atr))
    : 1;
  const volScale = cycle?.volScale ?? volSize * (weakTrend ? rules.betaWeakTrendScale : 1);
  const scale = volScale * (plan.branch === 'counter' ? rules.betaCounterScale ?? .6 : 1);
  const equity = (cycle?.allocatedEquity ?? cash) * scale;
  const desired = lot(equity * rules.betaWeights[plan.step] / limit);
  const exposureRoom = lot((equity * risk.betaMaxExposure - cost) / limit);
  let qty = Math.min(desired, exposureRoom, lot(cash / limit));
  const adversePrice = roundedDown(limit * (1 - risk.betaStressDrop));
  while (qty > 0) {
    const debit = qty * limit + fee(limit, qty, 'buy');
    const postQty = shares + qty;
    const adversityLoss = cost + debit - adversePrice * postQty + fee(adversePrice, postQty, 'sell');
    if (debit <= cash + 1e-8 && adversityLoss <= equity * risk.betaCycleBudget + 1e-8) break;
    qty -= 100;
  }
  if (qty && rules.betaAddMode === 'feasible' && shares) {
    const after = qty + shares;
    const recoverPrice = ceil(limit + rules.betaReboundATR * atr);
    if (after * recoverPrice - fee(recoverPrice, after, 'sell') < cost + qty * limit + fee(limit, qty, 'buy')) qty = 0;
  }
  if (runtime?.partialBuyDates?.has(day.date)) qty = qty >= 200 ? Math.max(100, lot(qty / 2)) : qty;
  const miss = runtime?.skipBuyDates?.has(day.date) || runtime?.skipBuyStamps?.includes(clock.stamp);
  const order = { ...plan, side: 'buy', stamp: clock.stamp, qty, limit, volScale,
    expires: Math.min(clock.barCount - 1, clock.barIndex + (rules.betaRestBars ?? 0)) };
  return { order, miss, resting: !!(rules.betaRestBars || rules.betaRestIntrabar),
    blockedBy: !qty && cash < limit * 100 + fee(limit, 100, 'buy') ? 'cash' : 'risk_budget' };
}

/** 成交后更新规则自有状态；返回需要引擎提交到账本的风控指令。 */
function onFill(event, context) {
  const { config, state } = context;
  const { risk } = config;
  const directives = { resetAccountGate: false, resetAccountPeak: false };
  if (event.side === 'buy') {
    if (event.cycleOpened) {
      state.cycle = {
        stage: 0, clipCount: 0, tailSince: null, exitReason: null,
        peakClose: event.price, peakAtArm: 0, atrAtArm: 0,
        volScale: event.order.volScale, allocatedEquity: event.cashBefore,
      };
    }
    state.cycle.stage++;
    return directives;
  }
  if (event.closed) {
    if (event.cycleNet < 0 && event.reason !== 'basket_target' ||
      event.reason === 'loss_exit' || event.reason === 'account_loss_exit') {
      state.cooldownUntil = event.dayIndex + risk.betaCooldown;
      state.lossReentry = true;
      directives.resetAccountGate = true;
      if (event.reason === 'account_loss_exit') {
        directives.resetAccountPeak = true;
        if (risk.betaEquityCooldown) {
          state.cooldownUntil = event.dayIndex + Math.max(risk.betaCooldown, risk.betaEquityCooldown);
          state.equityReentry = true;
        }
      }
    }
    state.cycle = null;
  } else if (event.clip) {
    state.cycle.clipCount++;
    if (risk.betaClipRefill) state.cycle.stage--;
  } else {
    state.cycle.tailSince = event.dayIndex;
    state.cycle.peakAtArm = event.price;
    state.cycle.atrAtArm = event.atr;
    state.cycle.peakClose = event.price;
  }
  return directives;
}

/** 触发跟踪保护：把周期切换到尾仓跟踪状态。 */
function onArm(event, context) {
  const cycle = context.state.cycle;
  cycle.tailSince = event.dayIndex;
  cycle.peakAtArm = event.price;
  cycle.atrAtArm = event.atr;
  cycle.peakClose = event.price;
}

/** 窗口收盘后更新周期峰值。 */
function onBarClose(event, context) {
  const cycle = context.state.cycle;
  if (cycle) cycle.peakClose = Math.max(cycle.peakClose, event.price);
}

/** 回测收口：给出保本价与下一目标价。 */
function finalize(context) {
  const { config, market, portfolio, fee } = context;
  const shares = portfolio.shares;
  if (!shares) return { breakeven: null, target: null };
  const breakeven = exitPrice(Math.max(0, portfolio.cost - portfolio.cycle.net), shares, 0, fee);
  return {
    breakeven,
    target: ceil(breakeven + Math.max(config.risk.betaTakeATR * market.atr, config.risk.betaTakePct * breakeven)),
  };
}

export const ladderRuleSet = {
  id: 'ladder',
  requiresATR: true,
  version: '1',
  schema: RULE_SET_SCHEMA,
  parameters,
  defaults,
  createFeatures,
  createState,
  schedule,
  executionPriority,
  onDay,
  onCorporateAction,
  planExit,
  planEntry,
  onFill,
  onTrigger: onArm,
  onBarClose,
  finalize,
};
