// Execution/v1 撮合合同。
// 撮合只根据订单意图和行情产生成交事实，不修改账本，也不推导账户状态。
export const EXECUTION_SCHEMA = 'Execution/v1';

const REQUIRED = ['schema', 'parameters', 'defaults', 'feeModel', 'accepts', 'tryFill', 'describe'];

/** 校验撮合适配器是否满足合同。 */
export function assertExecution(execution) {
  if (!execution || typeof execution !== 'object') throw new Error('撮合适配器需要是对象');
  if (execution.schema !== EXECUTION_SCHEMA) throw new Error('撮合适配器 schema 必须是 ' + EXECUTION_SCHEMA);
  for (const key of REQUIRED) {
    if (execution[key] === undefined || execution[key] === null) throw new Error('撮合适配器缺少合同成员 ' + key);
  }
  for (const key of ['feeModel', 'accepts', 'tryFill', 'describe']) {
    if (typeof execution[key] !== 'function') throw new Error('撮合适配器成员 ' + key + ' 需要是函数');
  }
  return execution;
}

/**
 * 成交事实：撮合唯一可以产出的结果。
 * 账本据此记账，规则只能通过 onFill 观察，不能覆盖。
 */
export function createFill({ intent, bar, price, fillType }) {
  if (!(price > 0)) throw new Error('成交价格必须为正');
  if (!bar || typeof bar.stamp !== 'string') throw new Error('成交必须绑定行情窗口');
  return { side: intent.side, qty: intent.qty, bar, price, fillType };
}
