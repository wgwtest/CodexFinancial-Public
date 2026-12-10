// 跨领域共享的纯计算工具：价格取整、手数换算与保本价求解。
// 不依赖任何领域模块，策略核心、规则、撮合与行情适配器都可以直接使用。
export const cents = value => Math.round(value * 100) / 100;
export const ceil = value => Math.ceil(value * 100 - 1e-8) / 100;

/** A 股 100 股整手换算，向下取整且不为负。 */
export const lot = value => Math.max(0, Math.floor(value / 100) * 100);

/** 限价向下取整到分，避免信号价被四舍五入抬高。 */
export const roundedDown = price => Math.floor((price + 1e-9) * 100) / 100;

function defaultFee(price, quantity, side) {
  const amount = price * quantity;
  return Math.max(5, amount * .0003) + amount * (.00001 + (side === 'sell' ? .0005 : 0));
}

/** 求出在给定费用模型下，卖出后净收入达到 cost*(1+profit) 的最低成交价。 */
export function exitPrice(cost, quantity, profit = 0, feeFor = defaultFee) {
  const target = cost * (1 + profit);
  let price = ceil(target / quantity);
  while (price * quantity - feeFor(price, quantity, 'sell') < target - 1e-7) {
    price = cents(price + .01);
  }
  return price;
}
