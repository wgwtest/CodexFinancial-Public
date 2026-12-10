const nonnegative = n => Number.isFinite(n) && n >= 0;
const fraction = n => nonnegative(n) && n <= 1;
const boolean = value => typeof value === 'boolean';
const count = n => Number.isInteger(n) && n >= 0;
const positiveCount = n => count(n) && n > 0;
const oneOf = (...options) => value => options.includes(value);
const slots = value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length &&
  value.every(n => count(n) && n < 8);
const entry = oneOf('priorBand', 'regimeSwitch', 'breakout', 'supportTurn', 'closePullback', 'dayDip', 'gapReclaim', 'washout', 'breakoutRetest');
const exit = oneOf('trail', 'split', 'clip', 'whole');
const regime = oneOf('none', 'trend', 'stable', 'reclaim', 'volatility');

function schema(groups) {
  return Object.fromEntries(groups.flatMap(([validate, keys]) => keys.trim().split(/\s+/).map(key => [key, validate])));
}

export const ladderParameters = {
  ...schema([
    [nonnegative, `betaAddATR betaAtrCeiling betaBreakoutCeiling betaClipATR betaClipSeparation betaCounterDepth
      betaCounterTakeATR betaDepthATR betaEntryBufferATR betaLiftATR betaMarketTolerance betaRearmTopATR
      betaReboundATR betaShockATR betaSupportBuffer betaTailCapATR betaTakeATR betaTrailATR betaVolScaleCap betaVolScaleFloor`],
    [fraction, `betaAccountDrawdown betaAddPct betaBandMaxGap betaClipFraction betaCounterScale betaCounterStop
      betaCycleBudget betaHardCycleCash betaLockedFrac betaLongGap betaMarketRisk betaMaxExposure betaStopPct
      betaStressDrop betaTakePct betaTargetFadeFloor betaTrendPremium betaTrendTolerance betaVolTarget
      betaWeakTrendScale betaWeakTrendThreshold`],
    [count, `betaAddDeadline betaAddSpacing betaClipMax betaCooldown betaDamageMinAge betaEquityCooldown
      betaRestBars betaRiskTrendLen betaTailDays betaTargetFadeDays`],
    [positiveCount, 'betaBreakoutDays betaCounterMaxHold betaLookback betaMaxHold betaRetestAge betaSlowLen'],
    [boolean, 'betaBandUnconfirmedAdd betaClipRefill betaLongGateAdds betaMarketGateAdds betaProtectTail betaRestIntrabar'],
    [slots, 'betaCounterSlots betaSlots betaTrendSlots'],
    [entry, 'betaEntry'],
    [value => value !== 'regimeSwitch' && entry(value), 'betaCounterEntry betaTrendEntry'],
    [regime, 'betaRegime betaCounterRegime'],
    [exit, 'betaExit betaCounterExit'],
  ]),
  betaAddMode: oneOf('dip', 'recover', 'feasible', 'reclaim', 'priorBand'),
  betaBandType: oneOf('simple', 'support', 'retest'),
  betaEquityReentry: oneOf('monthly', 'rising', 'trend', 'none'),
  betaExecutionPriority: oneOf('buy_windows', 'sell_first'),
  betaLongGate: oneOf('mild', 'repair', 'strict'),
  betaMarketGate: oneOf('pass', 'benign', 'strength', 'relative', 'relief', 'dislocation'),
  betaMarketProxy: value => typeof value === 'string' && value.trim().length > 0,
  betaReentry: oneOf('cooldown', 'reclaim', 'trend'),
  betaRiskMode: oneOf('always', 'decay', 'trough'),
  betaWeights: value => Array.isArray(value) && value.length > 0 &&
    value.every(n => fraction(n) && n > 0),
};

export const executionParameters = schema([
  [nonnegative, 'betaCageSpread commissionMin penetration slip'],
  [fraction, 'betaMaxParticipation commissionRate dividendRetention'],
  [n => count(n) && n < 8, 'delay'],
  [boolean, `betaClampMarket betaOpenOnly betaPriceCage fineExecution fixedBuyFill fixedExitFill floorSplitShares
    historicalStampTax historicalTransferFee roundFees strictFill`],
]);

export function validateParameters(values, schemas, location) {
  for (const [key, value] of Object.entries(values)) {
    const allowed = schemas.find(candidate => Object.hasOwn(candidate, key));
    if (!allowed) throw new Error(location + ' 中有未知参数 ' + key);
    if (!allowed[key](value)) throw new Error(location + '.' + key + ' 的值无效');
  }
}
