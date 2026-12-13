// 合成行情走同一条人民币计算路径，无独立的资金或权重覆盖。
import { resolveBacktestInput, runBacktest } from './backtest-service.mjs';
import { BACKTEST_REPLAY_DTO_SCHEMA, mapBacktestReplay } from './mappers/backtest-replay.mjs';
import { DEFAULT_CAPITAL } from '../contracts/run-request.mjs';

const cache = new WeakMap();
export function demoReplay(market, strategy, capital = DEFAULT_CAPITAL) {
  const cached = cache.get(market);
  if (cached?.strategy === strategy && cached.capital === capital) return cached.replay;
  const result = runBacktest(resolveBacktestInput(market), { strategy, capital });
  const replay = {
    schema: BACKTEST_REPLAY_DTO_SCHEMA,
    strategy: strategy.id, version: strategy.version, symbol: market.symbol,
    from: market.firstDate, to: market.snapshotDate, source: market.quote.source,
    books: [mapBacktestReplay('demo', result)], decisionTrace: result.decisionTrace, priceWindows: result.priceWindows,
    events: result.events, comparisons: [],
  };
  cache.set(market, { strategy, capital, replay });
  return replay;
}
