export const cents = value => Math.round(value * 100) / 100;
export const ceil = value => Math.ceil(value * 100 - 1e-8) / 100;

function fee(price, quantity, side) {
  const amount = price * quantity;
  return Math.max(5, amount * .0003) + amount * (.00001 + (side === 'sell' ? .0005 : 0));
}

export function exitPrice(cost, quantity, profit = 0, feeFor = fee) {
  const target = cost * (1 + profit);
  let price = ceil(target / quantity);
  while (price * quantity - feeFor(price, quantity, 'sell') < target - 1e-7) {
    price = cents(price + .01);
  }
  return price;
}
