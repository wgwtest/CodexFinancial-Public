// 端到端工程夹具，只用于验证下单、撮合和投影。不注册为可选的研究方案。
import { holdRuleSet } from './hold-rule-set.mjs';
export const fixedRuleSet = {
  ...holdRuleSet,
  id: 'fixed',
  planEntry({ clock, market, portfolio, fee }) {
    if (clock.barIndex !== 1 || portfolio.shares || portfolio.lastExitDay >= 0) return null;
    const limit = market.lastKnown;
    const qty = portfolio.cash >= 100 * limit + fee(limit, 100, 'buy') ? 100 : 0;
    return { resting: true, blockedBy: 'cash', order: {
      side: 'buy', qty, limit, signalAt: clock.knownUntil, stamp: clock.stamp, expires: clock.barIndex,
    } };
  },
  planExit({ clock, portfolio }) {
    const age = clock.dayIndex - portfolio.lastBuyDay;
    if (age <= 0) return { age };
    return { age, reason: 'fixture_exit',
      sell: { intent: { type: 'market', qty: portfolio.shares, reason: 'fixture_exit' } } };
  },
};
