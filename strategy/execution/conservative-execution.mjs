// 保守撮合适配器：依据订单意图、行情窗口和交易约束产生成交事实。
// 只返回成交或未成交，不修改账本，也不推导账户状态。
import { cents } from '../../shared/pricing.mjs';
import { EXECUTION_SCHEMA, createFill } from '../contracts/execution.mjs';
import { parameterSchema, validators } from '../../contracts/strategy-config.mjs';

const { nonnegative, fraction, boolean, count } = validators;

export const parameters = parameterSchema([
  [nonnegative, 'betaCageSpread commissionMin penetration slip'],
  [fraction, 'betaMaxParticipation commissionRate dividendRetention'],
  [n => count(n) && n < 8, 'delay'],
  [boolean, `betaClampMarket betaOpenOnly betaPriceCage fineExecution fixedBuyFill fixedExitFill
    floorSplitShares historicalStampTax historicalTransferFee roundFees strictFill`],
]);

export const defaults = {
  historicalStampTax: true, historicalTransferFee: true,
  slip: .01, penetration: .01, delay: 0, strictFill: true,
  betaMaxParticipation: .02,
};

/**
 * 策略时点参数：决定何时下单，属于策略选择而不是撮合口径。
 * 其余撮合参数（费用、滑点、参与率、价格笼子、成交严格性）共同构成可比较口径。
 */
export const timingParameters = ['delay'];

/** 当日费用模型：佣金、过户费与卖出印花税，按历史费率切换。 */
function feeModel(config, date) {
  const stampDuty = config.historicalStampTax && date < '2023-08-28' ? .001 : .0005;
  const transfer = config.historicalTransferFee && date < '2022-04-29' ? .00002 : .00001;
  return (price, quantity, side) => {
    const amount = price * quantity;
    const total = Math.max(config.commissionMin ?? 5, amount * (config.commissionRate ?? .0003)) +
      amount * (transfer + (side === 'sell' ? stampDuty : 0));
    return config.roundFees ? cents(total) : total;
  };
}

function canTrade(bar, day, config, side, qty, runtime) {
  if (day.noTrade || bar.v <= 0 || bar.h <= bar.l || qty > bar.v * config.betaMaxParticipation) return false;
  if (side === 'sell' && runtime?.skipSellDates?.has(day.date)) return false;
  return (side === 'buy' ? bar.o < day.policy.upper : bar.o > day.policy.lower);
}

function fillLimit(bars, day, config, side, limit, qty, resting, runtime) {
  const lower = day.policy.lower;
  const upper = day.policy.upper;
  if ((limit < lower - 1e-8 && side === 'buy') || limit > upper + 1e-8) return null;
  const executableLimit = side === 'sell' ? Math.max(lower, limit) : limit;
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index];
    if (!canTrade(bar, day, config, side, qty, runtime)) continue;
    if (side === 'sell') {
      if (bar.h + 1e-8 >= executableLimit + config.penetration) {
        const price = config.fixedExitFill ? executableLimit : cents(Math.max(executableLimit, bar.o - config.slip));
        return { bar, price, fillType: 'sell_limit' };
      }
    } else {
      if (index === 0 || resting) {
        const price = cents(bar.o + config.slip);
        if (price <= limit + 1e-8 && (!config.strictFill || price <= bar.h + 1e-8)) {
          return { bar, price: config.fixedBuyFill && resting ? Math.min(limit, bar.h, upper) : price, fillType: 'opening' };
        }
      }
      if (resting && limit <= bar.h + 1e-8 && bar.l + config.penetration <= limit + 1e-8) {
        return { bar, price: limit, fillType: 'resting_limit' };
      }
      if (!resting) return null;
    }
  }
  return null;
}

function marketSale(bars, day, config, qty, runtime) {
  const bar = bars.find(candidate => canTrade(candidate, day, config, 'sell', qty, runtime));
  if (!bar) return null;
  const price = cents(bar.o - config.slip);
  return { bar, price: config.betaClampMarket ? Math.max(bar.l, price) : price, fillType: 'market_risk' };
}

/** 价格笼子检查：限价是否落在当日可申报范围内。 */
function accepts(intent, market, config) {
  if (!config.betaPriceCage || market.day.date < '2023-04-10') return true;
  const limit = intent.side === 'sell' ? Math.max(market.day.policy.lower, intent.limit) : intent.limit;
  const benchmark = market.bars[0].o;
  const bid = cents(benchmark - (config.betaCageSpread ?? .01));
  const ask = cents(benchmark + (config.betaCageSpread ?? .01));
  const buyCap = cents(Math.max(ask * 1.02, ask + .10));
  const sellFloor = cents(Math.min(bid * .98, bid - .10));
  return intent.side === 'buy' ? limit <= buyCap + 1e-8 : limit + 1e-8 >= sellFloor;
}

/** 尝试把订单意图撮合为成交事实；未成交返回 null。 */
function tryFill(intent, market, config) {
  const found = intent.type === 'market'
    ? marketSale(market.bars, market.day, config, intent.qty, market.runtime)
    : fillLimit(market.bars, market.day, config, intent.side, intent.limit, intent.qty, !config.betaOpenOnly && !!intent.resting, market.runtime);
  if (!found || found.price < market.day.policy.lower || found.price > market.day.policy.upper) return null;
  return createFill({ intent, ...found });
}

function describe() {
  return {
    id: 'conservative',
    schema: EXECUTION_SCHEMA,
    assumptions: ['限价单需穿透或到达限价', '开盘成交计入滑点', '成交量受参与率上限约束', '卖出受 T+1 与跌停约束'],
  };
}

export const conservativeExecution = {
  schema: EXECUTION_SCHEMA,
  parameters,
  defaults,
  timingParameters,
  feeModel,
  accepts,
  tryFill,
  describe,
};
