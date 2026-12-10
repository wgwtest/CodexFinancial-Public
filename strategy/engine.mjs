import assert from 'node:assert/strict';
import {cents, ceil, exitPrice} from './pricing.mjs';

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
  historicalStampTax: true, historicalTransferFee: true,
  slip: .01, penetration: .01, delay: 0, strictFill: true,
};

const roundedDown = price => Math.floor((price + 1e-9) * 100) / 100;
const lot = value => Math.max(0, Math.floor(value / 100) * 100);
const endDate = stamp => stamp.slice(0, 10);
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const starts = ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'];
const featureCache = new WeakMap();

function marketFeatures(input, config) {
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

function makeFees(config, date) {
  const stampDuty = config.historicalStampTax && date < '2023-08-28' ? .001 : .0005;
  const transfer = config.historicalTransferFee && date < '2022-04-29' ? .00002 : .00001;
  return (price, quantity, side) => {
    const amount = price * quantity;
    const total = Math.max(config.commissionMin ?? 5, amount * (config.commissionRate ?? .0003)) +
      amount * (transfer + (side === 'sell' ? stampDuty : 0));
    return config.roundFees ? cents(total) : total;
  };
}

function fillLimit(bars, day, config, side, limit, qty, resting) {
  const lower = cents(day.reference * .9);
  const upper = cents(day.reference * 1.1);
  if (limit < lower - 1e-8 && side === 'buy') return null;
  const executableLimit = side === 'sell' ? Math.max(lower, limit) : limit;
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index];
    if (!canTrade(bar, day, config, side, qty)) continue;
    if (side === 'sell') {
      if (bar.h + 1e-8 >= executableLimit + config.penetration) {
        const price = config.fixedExitFill ? executableLimit : cents(Math.max(executableLimit, bar.o - config.slip));
        return {bar, price, fillType: 'sell_limit'};
      }
    } else {
      if (index === 0 || resting) {
        const price = cents(bar.o + config.slip);
        if (price <= limit + 1e-8 && (!config.strictFill || price <= bar.h + 1e-8)) {
          return {bar, price: config.fixedBuyFill && resting ? Math.min(limit, bar.h, upper) : price, fillType: 'opening'};
        }
      }
      if (resting && limit <= bar.h + 1e-8 && bar.l + config.penetration <= limit + 1e-8) {
        return {bar, price: limit, fillType: 'resting_limit'};
      }
      if (!resting) return null;
    }
  }
  return null;
}

function canTrade(bar, day, config, side, qty) {
  if (day.noTrade || bar.v <= 0 || bar.h <= bar.l || qty > bar.v * config.betaMaxParticipation) return false;
  if (side === 'sell' && config.skipSellDates?.has(day.date)) return false;
  return !day.reference || (side === 'buy' ? bar.o < cents(day.reference * 1.1) : bar.o > cents(day.reference * .9));
}

function acceptsLimit(day, config, side, limit, benchmark) {
  if (!config.betaPriceCage || day.date < '2023-04-10') return true;
  const bid = cents(benchmark - (config.betaCageSpread ?? .01));
  const ask = cents(benchmark + (config.betaCageSpread ?? .01));
  const buyCap = cents(Math.max(ask * 1.02, ask + .10));
  const sellFloor = cents(Math.min(bid * .98, bid - .10));
  return side === 'buy' ? limit <= buyCap + 1e-8 : limit + 1e-8 >= sellFloor;
}

function marketSale(bars, day, config, qty) {
  const bar = bars.find(candidate => canTrade(candidate, day, config, 'sell', qty));
  if (!bar) return null;
  const price = cents(bar.o - config.slip);
  return {bar, price: config.betaClampMarket ? Math.max(bar.l, price) : price, fillType: 'market_risk'};
}

function benchmarkAllows(config, feature, benchmark) {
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

export function runCandidate(series, {capital, start = 0, end = series.length - 1, trace = true}, parameters = {}) {
  const cfg = {...defaults, ...parameters};
  const features = marketFeatures(series, cfg);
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
    const benchmarkOK = benchmarkAllows(cfg, feature, broad);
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
      const prepareBuy = () => {
        if (slot === undefined || i <= lastExitDay || pending || cycle?.exitReason || cycle?.tailSince != null) return null;
        if (!benchmarkOK && (!shares || cfg.betaMarketGateAdds)) return null;
        if (cfg.betaLongGate && (!shares || cfg.betaLongGateAdds)) {
          const mild = !!trend && feature.fastAvg >= trend.average * (1 - (cfg.betaLongGap ?? .04));
          if (!(cfg.betaLongGate === 'mild' ? mild : cfg.betaLongGate === 'repair' ? repaired : strictRecovery)) return null;
        }
        const atSignal = day.b.slice(0, slot);
        const signalAt = atSignal.at(-1)?.stamp ?? series[i - 1]?.b.at(-1).stamp;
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
        const order = {...plan, side: 'buy', stamp, qty, limit, volScale, expires: Math.min(day.b.length - 1, j + (cfg.betaRestBars ?? 0))};
        return {order, miss};
      };
      const preplanned = cfg.betaExecutionPriority === 'buy_windows' ? prepareBuy() : null;
      const reservedBuyWindow = cfg.betaExecutionPriority === 'buy_windows' &&
        (pending || preplanned?.order.qty > 0 && !preplanned.miss);
      if (shares) {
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
        if (!cycle.exitReason) {
          const damage = lastKnown * shares < cost * (1 - stopPct);
          const decaying = feature.slowWarm && (!feature.slowRising || lastKnown < feature.slowAvg * .97);
          const hitStop = cfg.betaRiskMode === 'always' ? damage :
            cfg.betaRiskMode === 'decay' ? damage && decaying : damage && lastKnown < feature.trough;
          if (cfg.betaAccountDrawdown && accountPeak - equityKnown >= cfg.betaAccountDrawdown * accountGateLevel) {
            cycle.exitReason = 'account_loss_exit';
          } else if (age >= maxHold) {
            cycle.exitReason = 'time_exit';
          } else if (cfg.betaMarketRisk && broad && broad.d15 < -cfg.betaMarketRisk &&
            age >= cfg.betaDamageMinAge && lastKnown * shares < cost * .96) {
            cycle.exitReason = 'loss_exit';
          } else if (age >= cfg.betaDamageMinAge && hitStop || cfg.betaHardCycleCash && cost - shares * lastKnown >= capital * cfg.betaHardCycleCash) {
            cycle.exitReason = 'loss_exit';
          } else if (cycle.tailSince !== null &&
            (lastKnown <= Math.max(cfg.betaProtectTail ? breakeven : 0, cycle.peakClose - cfg.betaTrailATR * atr) ||
              i - cycle.tailSince >= cfg.betaTailDays)) {
            cycle.exitReason = 'trail_exit';
          }
        }
        if (cycle.exitReason) pending = null;
        if (lastBuyDay < i) {
          const tailTarget = ceil(Math.max(breakeven, cycle.peakAtArm) + cfg.betaTailCapATR * cycle.atrAtArm);
          let fill = null;
          let reason = cycle.exitReason;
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
          const cageOK = acceptsLimit(day, cfg, 'sell', Math.max(cents(day.reference * .9), limit), exec[0].o);
          if (trace) orders.push({side: 'sell', stamp, qty: sellQty, target: limit, risk: !!cycle.exitReason,
            suppressed: !!reservedBuyWindow && !cycle.exitReason, priceCageRejected: !cageOK && !cycle.exitReason, knownUntil: seen});
          if (reason) {
            fill = marketSale(exec, day, cfg, shares);
            if (!fill) block(stamp, 'risk_order_unfilled', {riskReason:reason, qty: shares});
          } else if (cageOK && !reservedBuyWindow && cycle.tailSince === null && exitStyle !== 'trail') {
            if (exitStyle === 'split' && shares >= 200) sellQty = Math.max(100, Math.min(lot(shares - 100), lot(shares * cfg.betaLockedFrac)));
            fill = fillLimit(exec, day, cfg, 'sell', limit, sellQty, false);
            if (fill) reason = clipBasis ? 'clip_low_cost_lot' : sellQty < shares ? 'profit_partial' : 'basket_target';
          } else if (cageOK && !reservedBuyWindow && cycle.tailSince !== null && cfg.betaTailCapATR > 0) {
            fill = fillLimit(exec, day, cfg, 'sell', limit, shares, false);
            if (fill) reason = 'profit_limit';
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
        if (!sold && !reservedBuyWindow && exitStyle === 'trail' && cycle.tailSince === null && !cycle.exitReason && lastBuyDay < i) {
          armTarget = target;
        }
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
