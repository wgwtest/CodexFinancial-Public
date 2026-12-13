// 阶梯规则的参数合同：按 rules（信号、结构与仓位）和 risk（风险预算与退出）分组。
import { parameterSchema, validators } from '../../../contracts/strategy-config.mjs';

const { nonnegative, fraction, boolean, count, positiveCount, oneOf, slots, text } = validators;

const entry = oneOf('priorBand', 'regimeSwitch', 'breakout', 'supportTurn', 'closePullback', 'dayDip', 'gapReclaim', 'washout', 'breakoutRetest');
const exit = oneOf('trail', 'split', 'clip', 'whole');
const regime = oneOf('none', 'trend', 'stable', 'reclaim', 'volatility');

/** rules 分组：入场信号、窗口结构、加仓阶梯、仓位规模与挂单窗口。 */
export const rulesSchema = parameterSchema([
  [nonnegative, `betaAddATR betaAtrCeiling betaBreakoutCeiling betaCounterDepth betaDepthATR
    betaEntryBufferATR betaLiftATR betaMarketTolerance betaRearmTopATR betaReboundATR betaShockATR
    betaSupportBuffer betaVolScaleCap betaVolScaleFloor`],
  [fraction, `betaAddPct betaBandMaxGap betaCounterScale betaLongGap betaTrendPremium betaTrendTolerance
    betaVolTarget betaWeakTrendScale betaWeakTrendThreshold`],
  [count, 'betaAddDeadline betaAddSpacing betaRestBars betaRiskTrendLen'],
  [positiveCount, 'betaBreakoutDays betaLookback betaRetestAge betaSlowLen'],
  [boolean, 'betaAddUnlimited betaBandUnconfirmedAdd betaLongGateAdds betaMarketGateAdds betaRestIntrabar'],
  [slots, 'betaCounterSlots betaSlots betaTrendSlots'],
  [entry, 'betaEntry'],
  [value => value !== 'regimeSwitch' && entry(value), 'betaCounterEntry betaTrendEntry'],
  [regime, 'betaRegime betaCounterRegime'],
]);

Object.assign(rulesSchema, {
  betaAddMode: oneOf('dip', 'recover', 'feasible', 'reclaim', 'priorBand'),
  betaBandType: oneOf('simple', 'support', 'retest'),
  betaExecutionPriority: oneOf('buy_windows', 'sell_first'),
  betaLongGate: oneOf('mild', 'repair', 'strict'),
  betaMarketGate: oneOf('pass', 'benign', 'strength', 'relative', 'relief', 'dislocation'),
  betaMarketProxy: text,
  betaWeights: value => Array.isArray(value) && value.length > 0 && value.every(n => fraction(n) && n > 0),
});

/** risk 分组：风险预算、退出方式、冷却与账户级风控。 */
export const riskSchema = parameterSchema([
  [nonnegative, `betaHighTolerance betaClipATR betaClipSeparation betaCounterTakeATR betaTailCapATR betaTakeATR betaTrailATR`],
  [fraction, `betaAccountDrawdown betaClipFraction betaCounterStop betaCycleBudget betaHardCycleCash
    betaLockedFrac betaMarketRisk betaMaxExposure betaStopPct betaStressDrop betaTakePct betaTargetFadeFloor`],
  [count, `betaClipMax betaCooldown betaDamageMinAge betaEquityCooldown betaTailDays betaTargetFadeDays`],
  [positiveCount, 'betaCounterMaxHold betaMaxHold'],
  [boolean, 'betaClipRefill betaProtectTail'],
  [exit, 'betaExit betaCounterExit'],
]);

Object.assign(riskSchema, {
  betaExtension: oneOf('sessionHigh'),
  betaEquityReentry: oneOf('monthly', 'rising', 'trend', 'none'),
  betaReentry: oneOf('cooldown', 'reclaim', 'trend'),
  betaRiskMode: oneOf('always', 'decay', 'trough'),
});

export const rulesDefaults = {
  betaEntry: 'washout', betaRegime: 'none', betaSlots: [2, 5, 6],
  betaLookback: 15, betaDepthATR: 1.25, betaLiftATR: .3, betaShockATR: 1.6,
  betaSlowLen: 35, betaTrendTolerance: .025, betaEntryBufferATR: .11,
  betaWeights: [.08, .12, .17], betaAddMode: 'recover',
  betaAddATR: 1.25, betaAddPct: .03, betaAddSpacing: 2, betaAddDeadline: 32, betaReboundATR: 1.35,
};

export const riskDefaults = {
  betaStressDrop: .18, betaCycleBudget: .065, betaMaxExposure: .38,
  betaStopPct: .115, betaDamageMinAge: 4, betaMaxHold: 55, betaCooldown: 6,
  betaReentry: 'reclaim', betaRiskMode: 'always',
  betaExit: 'split', betaTakeATR: 1.15, betaTakePct: .022,
  betaLockedFrac: .5, betaTrailATR: 1.7, betaTailDays: 20, betaTailCapATR: 4,
};

export const parameters = { rules: rulesSchema, risk: riskSchema };
export const defaults = { rules: rulesDefaults, risk: riskDefaults };
