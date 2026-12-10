// 回测回放 DTO 映射：把领域结果转换为前端成交回放合同。
// 只做形状转换，不修改输入。
export const BACKTEST_REPLAY_DTO_SCHEMA = 'BacktestReplayDTO/v1';

/**
 * @param {string} id 回放标识
 * @param {object} backtest 引擎结果
 */
export function mapBacktestReplay(id, { config, summary, trades, orders }) {
  const splits = orders.filter(order => order.side === 'split');
  let shares = 0, index = 0;
  return {
    id,
    capital: summary.capital,
    starterPct: config.rules.betaWeights[0] * 100,
    net: summary.liquidationNet,
    returnPct: 100 * summary.liquidationNet / summary.capital,
    maxDDPct: summary.maxDDPct,
    maxDeployed: summary.maxDeployed,
    finalShares: summary.shares,
    trades: trades.map(trade => {
      while (index < splits.length && splits[index].stamp <= trade.stamp) {
        shares = splits[index++].newQty;
      }
      const sell = trade.side === 'sell';
      shares = sell ? shares - trade.qty : trade.sharesAfter;
      return {
        kind: sell ? 'sell' : trade.step > 0 ? 'add' : 'buy',
        time: trade.fillWindowEnd, price: trade.price, shares: trade.qty, holdings: shares,
        fee: trade.fee, net: trade.net ?? null, reason: trade.reason ?? null,
      };
    }),
  };
}
