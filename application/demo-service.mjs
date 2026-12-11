// 合成演示回放应用服务：为合成行情预先生成各资金情景的成交回放 DTO。
// 只在行情为合成快照时使用，不访问文件系统，也不依赖 HTTP。
import { resolveBacktestInput, runBacktest } from './backtest-service.mjs';
import { mapBacktestReplay } from './mappers/backtest-replay.mjs';
import { legacyReplayPresets } from '../strategy/legacy-replay-presets.mjs';

const cache = new WeakMap();

/**
 * @param {object} market 合成行情快照
 * @param {object} strategy 已校验的 StrategyConfig/v2
 * @returns {{strategy: string, version: string, symbol: string, from: string, to: string, source: string, books: object[]}}
 */
export function demoReplay(market, strategy) {
  const cached = cache.get(market);
  if (cached?.strategy === strategy) return cached.replay;
  const input = resolveBacktestInput(market);
  const replay = {
    strategy: strategy.id,
    version: strategy.version,
    symbol: market.symbol,
    from: market.firstDate,
    to: market.snapshotDate,
    source: '合成示例行情 · 五分钟撮合代理',
    books: Object.keys(legacyReplayPresets(strategy)).map(profileId =>
      mapBacktestReplay(profileId, runBacktest(input, { strategy, profileId }))),
  };
  cache.set(market, { strategy, replay });
  return replay;
}
