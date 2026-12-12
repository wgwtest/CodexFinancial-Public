// 资金只来自一次运行。GUI 与 CLI 默认值不改变策略参数。
export const DEFAULT_CAPITAL = 100000;

export function assertCapital(capital) {
  const cents = typeof capital === 'number' ? Math.round(capital * 100) : NaN;
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents / 100 !== capital) {
    throw new Error('模拟本金须为大于零的人民币金额，最多两位小数');
  }
  return capital;
}

export function checkFields(request, allowed) {
  const unknown = Object.keys(request).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw new Error('未知运行参数 ' + unknown);
}
