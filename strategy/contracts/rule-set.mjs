import { validQuantity } from '../../contracts/trading-policy.mjs';
// StrategyRuleSet/v2 规则合同。
// 规则只读取稳定上下文并产生订单意图，不修改现金、持仓、成本或成交事实。
export const RULE_SET_SCHEMA = 'StrategyRuleSet/v2';

const REQUIRED = ['id', 'version', 'schema', 'parameters', 'createFeatures', 'createState', 'schedule',
  'executionPriority', 'onDay', 'onCorporateAction', 'planExit', 'planEntry', 'onFill',
  'onBarClose', 'finalize'];

/** 校验规则集合是否满足合同；引擎只接受通过校验的规则实现。 */
export function assertRuleSet(ruleSet) {
  if (!ruleSet || typeof ruleSet !== 'object') throw new Error('规则集合需要是对象');
  if (ruleSet.schema !== RULE_SET_SCHEMA) throw new Error('规则集合 schema 必须是 ' + RULE_SET_SCHEMA);
  for (const key of REQUIRED) {
    if (ruleSet[key] === undefined || ruleSet[key] === null) throw new Error('规则集合缺少合同成员 ' + key);
  }
  for (const key of ['createFeatures', 'createState', 'schedule', 'executionPriority', 'onDay', 'onCorporateAction',
    'planExit', 'planEntry', 'onFill', 'onBarClose', 'finalize']) {
    if (typeof ruleSet[key] !== 'function') throw new Error('规则集合成员 ' + key + ' 需要是函数');
  }
  if (ruleSet.onTrigger !== undefined && typeof ruleSet.onTrigger !== 'function') {
    throw new Error('onTrigger 需要是函数');
  }
  return ruleSet;
}

/**
 * 规则上下文：引擎向规则暴露的唯一只读视图。
 * 规则不得持有引擎内部对象，也不得通过上下文修改账户事实。
 *
 * @param {object} input
 * @param {{rules: object, risk: object, execution: object}} input.config 已解析的分组配置
 * @param {object} input.clock 交易日序号、窗口序号、时点与可见边界
 * @param {object} input.market 当日行情、当前窗口、特征与 ATR
 * @param {object} input.portfolio 账本只读快照
 * @param {object|null} input.pending 当前挂单
 * @param {Function} input.fee 当日费用模型
 * @param {object} input.state 规则自有状态
 * @param {object} input.runtime 运行期开关集合
 * @param {boolean} input.reservedBuyWindow 本窗口是否已预留买入窗口
 */
export function createRuleContext({ config, clock, market, portfolio, pending, fee, state, runtime, reservedBuyWindow }) {
  return Object.freeze({
    config, clock: Object.freeze(clock), market: Object.freeze(market), portfolio: freezeTree(portfolio),
    pending: pending && freezeTree(structuredClone(pending)), fee, state, runtime,
    reservedBuyWindow: !!reservedBuyWindow,
  });
}

export function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const part of Object.values(value)) freezeTree(part);
    Object.freeze(value);
  }
  return value;
}

/** 校验即将提交的订单意图；意图不得携带成交事实。 */
export function assertOrderIntent(intent, available = 0) {
  if (!intent || typeof intent !== 'object') throw new Error('订单意图需要是对象');
  if (intent.side !== 'buy' && intent.side !== 'sell') throw new Error('订单意图 side 无效');
  if (intent.type !== 'limit' && intent.type !== 'market') throw new Error('订单意图 type 无效');
  if (!validQuantity(intent.side, intent.qty, available)) {
    throw new Error('订单意图数量必须是正整手，卖出可包含全部零股');
  }
  if (intent.type === 'limit' && (!Number.isFinite(intent.limit) || intent.limit <= 0)) throw new Error('限价意图需要有效限价');
  return intent;
}
