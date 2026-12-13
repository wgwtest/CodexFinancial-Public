// 阶梯策略的纯计算和入场条件。观察和交易共用，禁止写账、修改策略状态或读取后续行情。
import { ceil, exitPrice, roundedDown } from '../../../shared/pricing.mjs';

export function entrySignal(rules, feature, day, preceding) {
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

export function marketView(context) {
  const { market } = context;
  const trend = market.feature.riskTrend;
  const repaired = !!trend && trend.rising && market.feature.fastAvg >= trend.average;
  const strictRecovery = repaired &&
    market.day.reference >= trend.shortTop - (context.config.rules.betaRearmTopATR ?? 1) * market.atr;
  return { trend, repaired, strictRecovery, benchmarkOK: benchmarkAllows(context.config.rules, market.feature,
    market.day.benchmarks?.[context.config.rules.betaMarketProxy ?? 'mixed']) };
}

// 仅供展示。给出满足 price <= trail 的最高整分报价，不改变引擎的原值比较。
export function lastTriggerPrice(trail) {
  const cents = Math.round(trail * 100);
  return (cents / 100 > trail ? cents - 1 : cents) / 100;
}

// 窗初下单与窗末快照用各自时点的上下文，共用同一个计算入口。
export function exitLevels({ config: { risk }, market: { atr }, portfolio, state: { cycle }, fee, clock }) {
  const { shares, cycle: ledgerCycle } = portfolio;
  const age = clock.dayIndex - ledgerCycle.firstDay;
  const targetBasis = Math.max(0, portfolio.cost - ledgerCycle.net);
  const breakeven = exitPrice(targetBasis, shares, 0, fee);
  const counter = ledgerCycle.branch === 'counter';
  const exitStyle = counter ? risk.betaCounterExit ?? risk.betaExit : risk.betaExit;
  const takeATR = counter ? risk.betaCounterTakeATR ?? risk.betaTakeATR : risk.betaTakeATR;
  const fade = risk.betaTargetFadeDays ? Math.max(risk.betaTargetFadeFloor ?? .25, 1 - age / risk.betaTargetFadeDays) : 1;
  const target = ceil(breakeven + fade * Math.max(takeATR * atr, risk.betaTakePct * breakeven));
  const trail = cycle.tailSince === null ? null : Math.max(cycle.protectedPrice ?? 0, risk.betaProtectTail ? breakeven : 0, cycle.peakClose - risk.betaTrailATR * atr);
  return { breakeven, counter, exitStyle, target, trail };
}

// 纯退出判断供下单与收盘后预览共用，只有下单逻辑会锁定退出原因。
export function exitReasonAt(context, { counter, trail }) {
  const { config, clock, market, portfolio, state: { cycle } } = context;
  const { risk } = config;
  const feature = market.feature;
  const atr = market.atr;
  const ledgerCycle = portfolio.cycle;
  const shares = portfolio.shares;
  const age = clock.dayIndex - ledgerCycle.firstDay;
  const equityKnown = portfolio.cash + shares * market.lastKnown;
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
      (market.lastKnown <= trail ||
        clock.dayIndex - cycle.tailSince >= risk.betaTailDays)) {
      reason = 'trail_exit';
    }
  }
  return reason;
}

export function entryGate(context) {
  const { config: { rules }, market, portfolio } = context;
  const { trend, repaired, strictRecovery, benchmarkOK } = marketView(context);
  const feature = market.feature;
  const shares = portfolio.shares;
  if (!benchmarkOK && (!shares || rules.betaMarketGateAdds)) return '指数条件未通过';
  if (rules.betaLongGate && (!shares || rules.betaLongGateAdds)) {
    const mild = !!trend && feature.fastAvg >= trend.average * (1 - (rules.betaLongGap ?? .04));
    if (!(rules.betaLongGate === 'mild' ? mild : rules.betaLongGate === 'repair' ? repaired : strictRecovery)) return '长期趋势未通过';
  }
  return null;
}

export function addLevel({ portfolio, market: { atr }, config: { rules } }) {
  return roundedDown(portfolio.lastBuy - Math.max(portfolio.lastBuy * rules.betaAddPct, atr * rules.betaAddATR));
}

export function hasAddLevel({ state: { cycle }, config: { rules }, clock, portfolio }) {
  return cycle.stage < rules.betaWeights.length && (rules.betaAddUnlimited || clock.dayIndex - portfolio.cycle.firstDay <= rules.betaAddDeadline);
}

export function addGate(context) {
  const { clock, portfolio, state: { cycle }, config: { rules } } = context;
  if (cycle.stage >= rules.betaWeights.length) return '已用完补仓档位';
  if (!hasAddLevel(context)) return '已过补仓期限';
  if (clock.dayIndex - portfolio.lastBuyDay < rules.betaAddSpacing) return '未满足补仓间隔';
  return null;
}

export function addSignalBlock({ market: { day, feature, atr }, config: { rules }, clock: { slot } }, atSignal, p, addThreshold) {
  const intradayLow = Math.min(...atSignal.map(bar => bar.l));
  const recovering = p > atSignal.at(-2)?.c && p - intradayLow >= rules.betaLiftATR * atr;
  const stable = Math.max(day.reference, feature.close3) - p < rules.betaShockATR * atr;
  let confirmed = p <= addThreshold && stable;
  if (rules.betaAddMode === 'recover' || rules.betaAddMode === 'feasible') confirmed = confirmed && recovering;
  if (rules.betaAddMode === 'reclaim') confirmed = confirmed && recovering && feature.reboundDay;
  if (rules.betaAddMode === 'priorBand') confirmed = slot === 0 && (feature.reboundDay || rules.betaBandUnconfirmedAdd) && stable;
  if (confirmed) return null;
  if (!stable) return '急跌保护暂停补仓';
  if (rules.betaAddMode !== 'priorBand' && p > addThreshold) return '采样价 ' + p.toFixed(2) + ' 高于补仓线';
  return '补仓确认条件未满足';
}
