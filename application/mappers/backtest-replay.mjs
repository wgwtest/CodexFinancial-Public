// 从已保存的成交事实生成通用投影。这里不加载规则或策略配置。
export const BACKTEST_REPLAY_DTO_SCHEMA = 'BacktestReplayDTO/v2';

export function mapBacktestReplay(id, { summary, trades }) {
  const counts = { buy: 0, add: 0, sell: 0 };
  const rows = trades.map(trade => {
    const kind = trade.side === 'sell' ? 'sell' : trade.entryKind;
    counts[kind]++;
    return {
      kind, orderId: trade.orderId, orderType: trade.orderType,
      time: trade.fillWindowEnd, price: trade.price, shares: trade.qty, holdings: trade.sharesAfter,
      fee: trade.fee, net: trade.net ?? null, reason: trade.reason ?? null,
    };
  });
  return {
    id, capital: summary.capital,
    markedNet: summary.markedNet, markedReturnPct: summary.markedReturnPct,
    liquidationNet: summary.liquidationNet, liquidationReturnPct: summary.liquidationReturnPct,
    maxDDPct: summary.maxDDPct, maxDeployed: summary.maxDeployed, finalShares: summary.shares,
    counts, tradedDays: new Set(rows.map(row => row.time.slice(0, 10))).size,
    trades: rows,
  };
}
