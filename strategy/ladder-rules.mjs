import { cents, ceil, exitPrice } from './pricing.mjs';
import { lot } from './execution.mjs';

const defaults = {
  betaEntry: 'washout', betaRegime: 'none', betaSlots: [2, 5, 6],
  betaLookback: 15, betaDepthATR: 1.25, betaLiftATR: .3, betaShockATR: 1.6,
  betaSlowLen: 35, betaTrendTolerance: .025, betaEntryBufferATR: .11,
  betaWeights: [.08, .12, .17], betaAddMode: 'recover', betaAddATR: 1.25, betaAddPct: .03,
  betaAddSpacing: 2, betaAddDeadline: 32, betaReboundATR: 1.35,
  betaStressDrop: .18, betaCycleBudget: .065, betaMaxExposure: .38,
  betaStopPct: .115, betaDamageMinAge: 4, betaMaxHold: 55, betaCooldown: 6,
  betaReentry: 'reclaim', betaRiskMode: 'always',
  betaExit: 'split', betaTakeATR: 1.15, betaTakePct: .022,
  betaLockedFrac: .5, betaTrailATR: 1.7, betaTailDays: 20, betaTailCapATR: 4,
  betaMaxParticipation: .02,
};

const roundedDown = price => Math.floor((price + 1e-9) * 100) / 100;
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const featureCache = new WeakMap();

export function marketFeatures(input, config) {
  const riskLen = config.betaRiskTrendLen ?? 0;
  const key = `${config.betaLookback}/${config.betaSlowLen}/${config.betaBreakoutDays ?? 5}/${config.betaRetestAge ?? 5}/${riskLen}`;
  const cached = featureCache.get(input) ?? new Map();
  if (cached.has(key)) return cached.get(key);
  const breakoutLength = config.betaBreakoutDays ?? 5;
  const retestAge = config.betaRetestAge ?? 5;
  const lookback = Math.max(config.betaSlowLen + 6, config.betaLookback + 3, breakoutLength + retestAge + 4, riskLen + 6, 22);
  const history = [];
  const features = input.map(day => {
    if (day.dividend || day.splitRatio) {
      const adjust = value => Math.max(.01, (value - (day.dividend ?? 0)) / (day.splitRatio ?? 1));
      for (const candle of history) {
        candle.close = adjust(candle.close);
        candle.low = adjust(candle.low);
        candle.high = adjust(candle.high);
        candle.atr /= day.splitRatio ?? 1;
      }
    }
    const recent = history.slice(-config.betaLookback);
    const lastFive = history.slice(-5).map(d => d.close);
    const fastAvg = mean(lastFive);
    const slow = history.slice(-config.betaSlowLen).map(d => d.close);
    const priorSlow = history.slice(-config.betaSlowLen - 5, -5).map(d => d.close);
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
      const current=history.slice(-riskLen);
      const past=history.slice(-riskLen-5,-5);
      const avg=mean(current.map(d=>d.close));
      const priorAvg=mean(past.map(d=>d.close));
      const shortTop=Math.max(...history.slice(-10).map(d=>d.high));
      riskTrend={average:avg,rising:avg>=priorAvg,shortTop};
    }
    const values = {
      warm: recent.length === config.betaLookback,
      slowWarm: slow.length === config.betaSlowLen && priorSlow.length === config.betaSlowLen,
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
    history.push({close: day.close, low: Math.min(...day.b.map(b => b.l)), high: Math.max(...day.b.map(b => b.h)), atr: day.atrBefore});
    if (history.length > lookback) history.shift();
    return values;
  });
  cached.set(key, features);
  featureCache.set(input, cached);
  return features;
}

function entrySignal(config, feature, day, preceding) {
  if (config.betaEntry === 'regimeSwitch') {
    const trending = feature.slowWarm && feature.slowRising &&
      feature.fastAvg >= feature.slowAvg * (1 + (config.betaTrendPremium ?? 0));
    const branch = trending ? 'trend' : 'counter';
    const allowed = trending ? config.betaTrendSlots : config.betaCounterSlots;
    if (allowed && !allowed.includes(preceding.length)) return null;
    const branchSignal = entrySignal({...config, betaEntry: trending ? config.betaTrendEntry ?? 'breakout' : config.betaCounterEntry ?? 'supportTurn',
      betaRegime: trending ? 'none' : config.betaCounterRegime ?? 'none',
      betaDepthATR: trending ? config.betaDepthATR : config.betaCounterDepth ?? config.betaDepthATR},
      feature, day, preceding);
    return branchSignal ? {...branchSignal, branch} : null;
  }
  const atr = day.atrBefore;
  if (config.betaEntry === 'priorBand') {
    if (!feature.warm) return null;
    if (config.betaRegime === 'trend' && !(feature.slowWarm && feature.slowRising && feature.fastAvg >= feature.slowAvg)) return null;
    if (config.betaRegime === 'stable' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg * (1 - config.betaTrendTolerance))) return null;
    if (config.betaRegime === 'reclaim' && !feature.reboundDay) return null;
    const buyLimit = day.reference - config.betaDepthATR * atr;
    const cap = config.betaBandType === 'support' ? feature.support + (config.betaSupportBuffer ?? .4) * atr :
      config.betaBandType === 'retest' ? feature.retestAnchor === null ? -Infinity : feature.retestAnchor + .25 * atr : Infinity;
    const p = roundedDown(Math.min(buyLimit, cap));
    if (p <= day.reference * (1 - (config.betaBandMaxGap ?? .08)) || p <= 0) return null;
    return {p, limit:p, branch:'default'};
  }
  const latest = preceding.at(-1);
  const prev = preceding.at(-2);
  if (!latest || !prev || !feature.warm) return null;
  const p = latest.c;
  const low = Math.min(...preceding.map(b => b.l));
  const recovering = p > prev.c && p - low >= config.betaLiftATR * atr;
  const sharpFall = Math.max(day.reference, feature.close3) - p >= config.betaShockATR * atr;
  const discount = Math.max(feature.average, day.reference) - Math.min(p, low);
  const regime = config.betaRegime;
  if (regime === 'trend' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg && feature.slowRising)) return null;
  if (regime === 'stable' && !(feature.slowWarm && feature.fastAvg >= feature.slowAvg * (1 - config.betaTrendTolerance))) return null;
  if (regime === 'reclaim' && !(feature.reboundDay || feature.slowWarm && feature.fastAvg >= feature.slowAvg)) return null;
  if (regime === 'volatility' && atr / p > config.betaAtrCeiling) return null;
  const threshold = config.betaDepthATR * atr;
  let signal = false;
  switch (config.betaEntry) {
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
        p <= feature.priorFiveHigh + (config.betaDepthATR + (config.betaBreakoutCeiling ?? .75)) * atr && latest.c >= prev.c;
      break;
    case 'breakoutRetest':
      signal = feature.retestAnchor !== null && recovering && !sharpFall &&
        p >= feature.retestAnchor - .16 * atr && p <= feature.retestAnchor + threshold &&
        low <= feature.retestAnchor + .25 * atr;
      break;
    default:
      throw new Error(`Unsupported entry rule ${config.betaEntry}`);
  }
  return signal ? {p, atr, low, recovering, feature, branch: 'default'} : null;
}

export function benchmarkAllows(config, feature, benchmark) {
  if (!config.betaMarketGate || config.betaMarketGate === 'pass') return true;
  if (!benchmark) return false;
  const {d3,d5,d15} = benchmark;
  const relative = feature.dayChange5 - d5;
  const tolerance = config.betaMarketTolerance ?? .025;
  switch (config.betaMarketGate) {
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
      throw new Error(`Unsupported market gate ${config.betaMarketGate}`);
  }
}

export function planBuy({cfg, day, feature, atr, i, j, slot, stamp, pending, cycle, shares, cash, cost,
  atSignal, barCount, previousStamp, lastExitDay, lastBuy, lastBuyDay, cooldownUntil, lossReentry,
  benchmarkOK, trend, repaired, strictRecovery, calcFee}) {
  if (slot === undefined || i <= lastExitDay || pending || cycle?.exitReason || cycle?.tailSince != null) return null;
  if (!benchmarkOK && (!shares || cfg.betaMarketGateAdds)) return null;
  if (cfg.betaLongGate && (!shares || cfg.betaLongGateAdds)) {
    const mild = !!trend && feature.fastAvg >= trend.average * (1 - (cfg.betaLongGap ?? .04));
    if (!(cfg.betaLongGate === 'mild' ? mild : cfg.betaLongGate === 'repair' ? repaired : strictRecovery)) return null;
  }
  const signalAt = atSignal.at(-1)?.stamp ?? previousStamp;
  if (!signalAt) return null;
  const p = atSignal.at(-1)?.c ?? day.reference;
  let plan = null;
  if (!shares && !lossReentry && i > cooldownUntil) {
    const entry = entrySignal(cfg, feature, day, atSignal);
    if (entry) plan = {step: 0, signalAt, observation: entry.p, slot, threshold: entry.limit ?? null, branch: entry.branch};
  } else if (shares && cycle.stage < cfg.betaWeights.length && i - lastBuyDay >= cfg.betaAddSpacing && i - cycle.firstDay <= cfg.betaAddDeadline) {
    const drop = Math.max(lastBuy * cfg.betaAddPct, atr * cfg.betaAddATR);
    const addThreshold = roundedDown(lastBuy - drop);
    const intradayLow = Math.min(...atSignal.map(bar => bar.l));
    const recovering = p > atSignal.at(-2)?.c && p - intradayLow >= cfg.betaLiftATR * atr;
    const stable = Math.max(day.reference, feature.close3) - p < cfg.betaShockATR * atr;
    let confirmed = p <= addThreshold && stable;
    if (cfg.betaAddMode === 'recover' || cfg.betaAddMode === 'feasible') confirmed = confirmed && recovering;
    if (cfg.betaAddMode === 'reclaim') confirmed = confirmed && recovering && feature.reboundDay;
    if (cfg.betaAddMode === 'priorBand') confirmed = slot === 0 && (feature.reboundDay || cfg.betaBandUnconfirmedAdd) && stable;
    if (confirmed) plan = {step: cycle.stage, signalAt, observation: p, slot, threshold: addThreshold, branch: cycle.branch};
  }
  if (!plan) return null;
  const limit = ceil(Math.min(plan.observation + Math.max(.03, cfg.betaEntryBufferATR * atr), plan.threshold ?? Infinity, cents(day.reference * 1.1)));
  const weakTrend = cfg.betaWeakTrendScale && feature.slowWarm && !feature.slowRising &&
    feature.fastAvg < feature.slowAvg * (1 - (cfg.betaWeakTrendThreshold ?? .04));
  const volSize = cfg.betaVolTarget
    ? Math.max(cfg.betaVolScaleFloor ?? .5, Math.min(cfg.betaVolScaleCap ?? 1.25, cfg.betaVolTarget * limit / atr))
    : 1;
  const volScale = cycle?.volScale ?? volSize * (weakTrend ? cfg.betaWeakTrendScale : 1);
  const scale = volScale * (plan.branch === 'counter' ? cfg.betaCounterScale ?? .6 : 1);
  const equity = (cycle?.allocatedEquity ?? cash) * scale;
  const desired = lot(equity * cfg.betaWeights[plan.step] / limit);
  const exposureRoom = lot((equity * cfg.betaMaxExposure - cost) / limit);
  let qty = Math.min(desired, exposureRoom, lot(cash / limit));
  const adversePrice = roundedDown(limit * (1 - cfg.betaStressDrop));
  while (qty > 0) {
    const debit = qty * limit + calcFee(limit, qty, 'buy');
    const postQty = shares + qty;
    const adversityLoss = cost + debit - adversePrice * postQty + calcFee(adversePrice, postQty, 'sell');
    if (debit <= cash + 1e-8 && adversityLoss <= equity * cfg.betaCycleBudget + 1e-8) break;
    qty -= 100;
  }
  if (qty && cfg.betaAddMode === 'feasible' && shares) {
    const after = qty + shares;
    const recoverPrice = ceil(limit + cfg.betaReboundATR * atr);
    if (after * recoverPrice - calcFee(recoverPrice, after, 'sell') < cost + qty * limit + calcFee(limit, qty, 'buy')) qty = 0;
  }
  if (cfg.partialBuyDates?.has(day.date)) qty = qty >= 200 ? Math.max(100, lot(qty / 2)) : qty;
  const miss = cfg.skipBuyDates?.has(day.date) || cfg.skipBuyStamps?.includes(stamp);
  const order = {...plan, side: 'buy', stamp, qty, limit, volScale, expires: Math.min(barCount - 1, j + (cfg.betaRestBars ?? 0))};
  return {order, miss};
}

export function assessExit({cfg, feature, atr, i, cycle, shares, cash, cost, capital,
  lastKnown, accountPeak, accountGateLevel, broad, calcFee}) {
  const age = i - cycle.firstDay;
  const equityKnown = cash + shares * lastKnown;
  const targetBasis = Math.max(0, cost - cycle.net);
  const breakeven = exitPrice(targetBasis, shares, 0, calcFee);
  const counter = cycle.branch === 'counter';
  const exitStyle = counter ? cfg.betaCounterExit ?? cfg.betaExit : cfg.betaExit;
  const takeATR = counter ? cfg.betaCounterTakeATR ?? cfg.betaTakeATR : cfg.betaTakeATR;
  const fade = cfg.betaTargetFadeDays ? Math.max(cfg.betaTargetFadeFloor ?? .25, 1 - age / cfg.betaTargetFadeDays) : 1;
  const target = ceil(breakeven + fade * Math.max(takeATR * atr, cfg.betaTakePct * breakeven));
  const maxHold = counter ? cfg.betaCounterMaxHold ?? cfg.betaMaxHold : cfg.betaMaxHold;
  const stopPct = counter ? cfg.betaCounterStop ?? cfg.betaStopPct : cfg.betaStopPct;
  let reason = cycle.exitReason;
  if (!reason) {
    const damage = lastKnown * shares < cost * (1 - stopPct);
    const decaying = feature.slowWarm && (!feature.slowRising || lastKnown < feature.slowAvg * .97);
    const hitStop = cfg.betaRiskMode === 'always' ? damage :
      cfg.betaRiskMode === 'decay' ? damage && decaying : damage && lastKnown < feature.trough;
    if (cfg.betaAccountDrawdown && accountPeak - equityKnown >= cfg.betaAccountDrawdown * accountGateLevel) {
      reason = 'account_loss_exit';
    } else if (age >= maxHold) {
      reason = 'time_exit';
    } else if (cfg.betaMarketRisk && broad && broad.d15 < -cfg.betaMarketRisk &&
      age >= cfg.betaDamageMinAge && lastKnown * shares < cost * .96) {
      reason = 'loss_exit';
    } else if (age >= cfg.betaDamageMinAge && hitStop || cfg.betaHardCycleCash && cost - shares * lastKnown >= capital * cfg.betaHardCycleCash) {
      reason = 'loss_exit';
    } else if (cycle.tailSince !== null &&
      (lastKnown <= Math.max(cfg.betaProtectTail ? breakeven : 0, cycle.peakClose - cfg.betaTrailATR * atr) ||
        i - cycle.tailSince >= cfg.betaTailDays)) {
      reason = 'trail_exit';
    }
  }
  const trailingTarget = exitStyle === 'trail' && cycle.tailSince === null && !reason ? target : null;
  return { age, breakeven, exitStyle, target, trailingTarget, reason };
}

export function planSell({cfg, cycle, shares, reason, reservedBuyWindow, exitStyle, target, breakeven,
  atr, lastKnown, calcFee}) {
  const tailTarget = ceil(Math.max(breakeven, cycle.peakAtArm) + cfg.betaTailCapATR * cycle.atrAtArm);
  let sellQty = shares;
  let limit = cycle.tailSince !== null ? tailTarget : target;
  let clipBasis = 0;
  if (!reason && !reservedBuyWindow && exitStyle === 'clip' && cycle.lastLot && cycle.stage > 1 &&
    cycle.clipCount < (cfg.betaClipMax ?? 1)) {
    const clipQty = Math.min(lot(shares - 100), lot(cycle.lastLot.qty * (cfg.betaClipFraction ?? 1)));
    if (clipQty > 0) {
      const lotCost = cycle.lastLot.cost * clipQty / cycle.lastLot.qty;
      const fair = exitPrice(lotCost, clipQty, 0, calcFee);
      const clipLimit = ceil(fair + (cfg.betaClipATR ?? .8) * atr);
      if (target - clipLimit > (cfg.betaClipSeparation ?? .8) * atr && lastKnown < breakeven - .2 * atr) {
        sellQty = clipQty;
        limit = clipLimit;
        clipBasis = lotCost;
      }
    }
  }
  let intent = null;
  if (reason) intent = { type: 'market', qty: shares, reason };
  else if (!reservedBuyWindow && cycle.tailSince === null && exitStyle !== 'trail') {
    const qty = exitStyle === 'split' && shares >= 200
      ? Math.max(100, Math.min(lot(shares - 100), lot(shares * cfg.betaLockedFrac)))
      : sellQty;
    intent = { type: 'limit', qty, reason: clipBasis ? 'clip_low_cost_lot' : qty < shares ? 'profit_partial' : 'basket_target' };
  } else if (!reservedBuyWindow && cycle.tailSince !== null && cfg.betaTailCapATR > 0) {
    intent = { type: 'limit', qty: shares, reason: 'profit_limit' };
  }
  return { sellQty, limit, clipBasis, intent };
}

export const ladderRules = { defaults, marketFeatures, benchmarkAllows, planBuy, assessExit, planSell };
