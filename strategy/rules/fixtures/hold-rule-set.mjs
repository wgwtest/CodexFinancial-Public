// 规则夹具：始终不产生订单的规则，用于证明引擎不依赖具体规则实现。
// 它实现完整合同，但 planEntry 恒返回 null，planExit 不产生卖出意图。
import { RULE_SET_SCHEMA } from '../../contracts/rule-set.mjs';

export const holdRuleSet = {
  id: 'hold',
  version: '1',
  schema: RULE_SET_SCHEMA,
  parameters: { rules: {}, risk: {} },
  defaults: { rules: {}, risk: {} },
  prepare: () => [],
  createState: () => ({ cycle: null }),
  schedule: () => new Map(),
  executionPriority: () => 'sell_first',
  onDay: () => undefined,
  onCorporateAction: () => undefined,
  planExit: () => ({ age: 0, reason: null, trailingTarget: null, sell: null }),
  planEntry: () => null,
  onFill: () => ({ resetAccountGate: false, resetAccountPeak: false }),
  onArm: () => undefined,
  onBarClose: () => undefined,
  finalize: () => ({ breakeven: null, target: null }),
};
