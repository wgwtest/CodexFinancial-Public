import { cents } from './pricing.mjs';

export const defaults = {
  historicalStampTax: true, historicalTransferFee: true,
  slip: .01, penetration: .01, delay: 0, strictFill: true,
};

export const lot = value => Math.max(0, Math.floor(value / 100) * 100);

export function makeFees(config, date) {
  const stampDuty = config.historicalStampTax && date < '2023-08-28' ? .001 : .0005;
  const transfer = config.historicalTransferFee && date < '2022-04-29' ? .00002 : .00001;
  return (price, quantity, side) => {
    const amount = price * quantity;
    const total = Math.max(config.commissionMin ?? 5, amount * (config.commissionRate ?? .0003)) +
      amount * (transfer + (side === 'sell' ? stampDuty : 0));
    return config.roundFees ? cents(total) : total;
  };
}

export function fillLimit(bars, day, config, side, limit, qty, resting) {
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

export function acceptsLimit(day, config, side, limit, benchmark) {
  if (!config.betaPriceCage || day.date < '2023-04-10') return true;
  const bid = cents(benchmark - (config.betaCageSpread ?? .01));
  const ask = cents(benchmark + (config.betaCageSpread ?? .01));
  const buyCap = cents(Math.max(ask * 1.02, ask + .10));
  const sellFloor = cents(Math.min(bid * .98, bid - .10));
  return side === 'buy' ? limit <= buyCap + 1e-8 : limit + 1e-8 >= sellFloor;
}

export function marketSale(bars, day, config, qty) {
  const bar = bars.find(candidate => canTrade(candidate, day, config, 'sell', qty));
  if (!bar) return null;
  const price = cents(bar.o - config.slip);
  return {bar, price: config.betaClampMarket ? Math.max(bar.l, price) : price, fillType: 'market_risk'};
}
