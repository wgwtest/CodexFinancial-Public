// 合成演示回放应用服务：为合成行情预先生成成交回放 DTO。
// 只在行情为合成快照时使用，不访问文件系统，也不依赖 HTTP。
import { resolveBacktestInput, runBacktest } from './backtest-service.mjs';
import { mapBacktestReplay } from './mappers/backtest-replay.mjs';

/** 合成演示使用的模拟本金；与网页「走势」页的本金输入默认值一致。 */
export const DEMO_CAPITAL = 100000;

/** 合成演示回放的固定标识。 */
export const DEMO_RUN_ID = 'demo';

const cache = new WeakMap();

/**
 * @param {object} market 合成行情快照
 * @param {object} strategy 已校验的 StrategyConfig/v2
 * @param {number} [capital] 模拟本金
 * @returns {{strategy: string, version: string, symbol: string, from: string, to: string, source: string, books: object[]}}
 */
export function demoReplay(market, strategy, capital = DEMO_CAPITAL) {
  const cached = cache.get(market);
  if (cached?.strategy === strategy && cached.capital === capital) return cached.replay;
  const input = resolveBacktestInput(market);
  const replay = {
    strategy: strategy.id,
    version: strategy.version,
    symbol: market.symbol,
    from: market.firstDate,
    to: market.snapshotDate,
    source: '合成示例行情 · 五分钟撮合代理',
    books: [mapBacktestReplay(DEMO_RUN_ID, runBacktest(input, { strategy, capital }))],
  };
  cache.set(market, { strategy, capital, replay });
  return replay;
}
