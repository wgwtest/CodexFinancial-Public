import { demoDays, snapshotDate } from './demo.mjs';
import { defaultStrategy, replay } from '../strategy/replay.mjs';

export const demoStrategy = {
  strategy: defaultStrategy.id,
  symbol: 'DEMO',
  from: demoDays[0].date,
  to: snapshotDate,
  source: '合成示例行情 · 五分钟撮合代理',
  books: Object.keys(defaultStrategy.profiles).map(id => {
    const { config, summary, trades } = replay(demoDays, { book: id });
    let holdings = 0;
    return {
      id, capital: summary.capital, starterPct: config.betaWeights[0] * 100,
      net: summary.liquidationNet,
      returnPct: 100 * summary.liquidationNet / summary.capital,
      trades: trades.map(trade => {
        holdings += trade.side === 'sell' ? -trade.qty : trade.qty;
        return {
          kind: trade.side === 'sell' ? 'sell' : trade.step > 0 ? 'add' : 'buy',
          time: trade.fillWindowEnd,
          price: trade.price, shares: trade.qty, holdings,
          fee: trade.fee, net: trade.net ?? null, reason: trade.reason ?? null,
        };
      }),
    };
  }),
};
