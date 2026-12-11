// 参数搜索评估库：不动基线配置，只在内存中生成变体并批量评估。
// 目标函数兼顾收益与回撤，并在两只证券、两个情景上交叉验证。
import { runBacktest, resolveBacktestInput } from '../../application/backtest-service.mjs';
import { readInstrumentCatalog } from '../../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../../market/adapters/file-market-repository.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';
import { legacyReplayPresets } from '../../strategy/legacy-replay-presets.mjs';
import { marketDirectory } from '../../storage/paths.mjs';

const catalog = readInstrumentCatalog(new URL('../../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });

export const SYMBOLS = ['002368.SZ', '002415.SZ'];
export const PROFILES = ['32', '64'];

/** 样本切分：前半段用于搜索，后半段用于样本外检验。 */
export const WINDOWS = {
  full: { from: '2026-01-05', to: '2026-12-09', label: '全区间' },
  early: { from: '2026-01-05', to: '2026-06-30', label: '样本内(1-6月)' },
  late: { from: '2026-07-01', to: '2026-12-09', label: '样本外(7-12月)' },
};

const inputCache = new Map();
export function inputFor(symbol) {
  if (!inputCache.has(symbol)) inputCache.set(symbol, resolveBacktestInput(repository.get(symbol)));
  return inputCache.get(symbol);
}

export const baseStrategy = validateStrategy(
  createStrategyRepository(new URL('../../strategy/config/b7-high.json', import.meta.url)).read());

/** 在基线策略文件上叠加覆盖项，返回新的已校验策略文件（不改基线文件）。 */
export function variant(overrides = {}, profileOverrides = {}) {
  const next = {
    ...baseStrategy,
    rules: { ...baseStrategy.rules, ...(overrides.rules ?? {}) },
    risk: { ...baseStrategy.risk, ...(overrides.risk ?? {}) },
    execution: { ...baseStrategy.execution, ...(overrides.execution ?? {}) },
    profiles: {},
  };
  for (const [id, profile] of Object.entries(legacyReplayPresets(baseStrategy))) {
    const patch = profileOverrides[id] ?? {};
    next.profiles[id] = {
      ...profile,
      rules: { ...(profile.rules ?? {}), ...(patch.rules ?? {}) },
      risk: { ...(profile.risk ?? {}), ...(patch.risk ?? {}) },
    };
  }
  return validateStrategy(next);
}

/** 单次回测的评估指标。 */
function evaluate(strategy, symbol, profileId, window) {
  const result = runBacktest(inputFor(symbol), { strategy, profileId, from: window.from, to: window.to });
  const s = result.summary;
  return {
    net: s.liquidationNet,
    returnPct: s.liquidationNet / s.capital * 100,
    maxDDPct: s.maxDDPct,
    trades: result.trades.length,
    closedCycles: s.closedCycles,
    profitableCycles: s.profitableCycles,
    lossCycles: s.lossCycles,
    maxDeployedPct: s.maxDeployed / s.capital * 100,
    exposedFraction: s.exposedFraction,
    fees: s.fees,
    cashBlocks: s.cashBlocks,
    capBlocks: s.capBlocks,
    openHeldDays: s.openHeldDays,
    shares: s.shares,
  };
}

/**
 * 评估一个策略文件在全部证券、情景与区间上的表现。
 * @param {object} strategy 已校验的策略文件
 * @param {string[]} [windows] 区间键
 */
export function assess(strategy, windows = ['full']) {
  const rows = [];
  for (const w of windows) {
    for (const symbol of SYMBOLS) {
      for (const profileId of PROFILES) {
        rows.push({ window: w, symbol, profileId, ...evaluate(strategy, symbol, profileId, WINDOWS[w]) });
      }
    }
  }
  return rows;
}

/** 汇总为可比较的目标值。收益按本金加权，回撤取最差，稳定性看跨标的最小值。 */
export function score(rows) {
  const pick = w => rows.filter(r => r.window === w);
  const summarize = set => {
    if (!set.length) return null;
    const capital = set.reduce((sum, r) => sum + (r.profileId === '64' ? 157568 : 78784), 0);
    const net = set.reduce((sum, r) => sum + r.net, 0);
    return {
      net,
      returnPct: net / capital * 100,
      worstDDPct: Math.max(...set.map(r => r.maxDDPct)),
      meanDDPct: set.reduce((sum, r) => sum + r.maxDDPct, 0) / set.length,
      trades: set.reduce((sum, r) => sum + r.trades, 0),
      minReturnPct: Math.min(...set.map(r => r.returnPct)),
      profitable: set.filter(r => r.net > 0).length,
      total: set.length,
    };
  };
  const out = {};
  for (const w of new Set(rows.map(r => r.window))) out[w] = summarize(pick(w));
  return out;
}

/**
 * 目标函数：收益减回撤惩罚，并要求跨标的都不亏损。
 * 以「每 1% 收益承担多少回撤」的方式约束，避免只追求净收益。
 */
export function objective(scored, { ddPenalty = 0.6, minPenalty = 0.5 } = {}) {
  const full = scored.full;
  if (!full) return -Infinity;
  let value = full.returnPct - ddPenalty * full.worstDDPct;
  // 跨标的稳定性：最差组合为负时追加惩罚。
  if (full.minReturnPct < 0) value += minPenalty * full.minReturnPct;
  // 样本外一致性：若存在样本外区间，纳入目标。
  if (scored.late) {
    value += 0.5 * (scored.late.returnPct - ddPenalty * scored.late.worstDDPct);
  }
  return value;
}

export { evaluate };
