// 回测应用服务：编排输入转换、引擎执行、报告装配与结果保存。
// 不访问文件系统、不依赖 HTTP，也不导入仓储实现；配置、源码指纹与仓储都由组合根注入。
import { runStrategyBacktest, validateStrategy } from '../strategy/backtest.mjs';
import { runBacktest as runEngine } from '../strategy/core/backtest-engine.mjs';
import { ruleSets } from '../strategy/rules/registry.mjs';
import { conservativeExecution } from '../strategy/execution/conservative-execution.mjs';
import { toBacktestInput, validateBacktestDays } from '../market/adapters/backtest-input.mjs';
import { digest } from '../shared/digest.mjs';
import { mapBacktestReplay } from './mappers/backtest-replay.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { invalidInput, notFound } from './errors.mjs';

/** 引擎溯源文件：账本、引擎、撮合适配器与共享价格函数。 */
export const ENGINE_FILES = [
  'strategy/core/backtest-engine.mjs',
  'strategy/core/portfolio-ledger.mjs',
  'strategy/execution/conservative-execution.mjs',
  'shared/pricing.mjs',
];
// 添加限价记录前的引擎指纹。仅对原始输入、规则和成交完全一致的旧回放补算。
const ENGINE_BEFORE_PRICE_WINDOWS = '30709131cc7b51f53262926e165a32338eeae948c3871966c8d089e248c08bd3';

export function replayPriceWindows(stored, market, sourceDigest) {
  if (stored.priceWindows) return stored.priceWindows;
  if (!sourceDigest || !stored.provenance || !stored.config) return null;
  const { provenance, meta } = stored;
  const engineHash = sourceDigest(ENGINE_FILES);
  if (provenance.engineHash !== engineHash && provenance.engineHash !== ENGINE_BEFORE_PRICE_WINDOWS) return null;
  const entry = Object.values(ruleSets).find(item =>
    sourceDigest(item.files.map(file => 'strategy/' + file)) === provenance.rulesHash);
  if (!entry) return null;
  let days;
  try {
    ({ days } = resolveBacktestInput(market));
  } catch {
    return null;
  }
  // 行情仅追加新交易日时也可复原。用原回放的完整输入指纹验证预热历史和每根 K 线。
  if (digest(days) !== provenance.digest) {
    days = days.filter(day => day.date <= meta.to);
    if (digest(days) !== provenance.digest) return null;
  }
  const start = days.findIndex(day => day.date === meta.from);
  const end = days.findIndex(day => day.date === meta.to);
  if (start < 0 || end < start) return null;
  const result = runEngine(days, {
    config: stored.config, capital: stored.book.capital, start, end,
    ruleSet: entry.ruleSet, execution: conservativeExecution,
  });
  return digest(mapBacktestReplay(meta.id, result)) === digest(stored.book) ? result.priceWindows : null;
}

/** 把行情快照转换为回测输入。 */
export function resolveBacktestInput(market) {
  if (market.synthetic) return { schema: 'BacktestInput/v1', symbol: market.symbol, days: market.days };
  return toBacktestInput(market);
}

/** 在已转换的交易日上运行回测并返回引擎结果。 */
export function runBacktest(input, { strategy, capital, profileId, from, to }) {
  validateStrategy(strategy);
  const days = input.days;
  validateBacktestDays(days);
  const start = days.findIndex(day => !from || day.date >= from);
  const end = days.findLastIndex(day => !to || day.date <= to);
  if (start < 0 || start > end) throw new Error('回测区间内没有交易日');
  if (days.slice(start, end + 1).some(day => !(day.atrBefore > 0))) {
    throw new Error('回测区间缺少已完成交易日的 ATR 预热数据');
  }
  return runStrategyBacktest(days, { strategy, capital, profileId, start, end });
}

/**
 * 运行回测并装配可持久化的报告。
 * @param {object} input BacktestInput/v1
 * @param {object} options
 * @param {(files: string[]) => string} options.sourceDigest 源码指纹端口
 */
export function runBacktestReport(input, { strategy, capital, profileId, from, to, source, symbol, sourceDigest }) {
  const backtest = runBacktest(input, { strategy, capital, profileId, from, to });
  const { config, summary, trades } = backtest;
  const bars = input.days.filter(day => day.date >= summary.from && day.date <= summary.to).flatMap(day => day.b);
  const fine = config.execution.fineExecution ? bars.filter(bar => bar.fine?.length).length : 0;
  const effectiveExecution = Object.fromEntries(Object.keys(conservativeExecution.parameters).sort()
    .filter(key => Object.hasOwn(config.execution, key)).map(key => [key, config.execution[key]]));
  const executionResolution = fine === bars.length ? '5分钟撮合' :
    fine ? '5分钟与30分钟混合撮合' : '30分钟撮合';
  return {
    backtest,
    report: {
      source,
      strategy: { id: strategy.id, version: strategy.version,
        profile: capital === undefined ? profileId : capital % 10000 === 0 ? `${capital / 10000}万元` : `${capital}元`,
        rules: strategy.ruleSet },
      input: {
        symbol, digest: digest(input.days), engineHash: sourceDigest(ENGINE_FILES),
        rulesHash: sourceDigest(ruleSets[strategy.ruleSet].files.map(file => 'strategy/' + file)),
        executionResolution, bars: bars.length, fineBars: fine,
      },
      config, execution: effectiveExecution, summary, trades,
    },
  };
}

/** 由网页提交策略、区间与模拟本金，使用当前市场缓存运行回测。 */
export function runCapitalBacktest({ market, backtests, strategyRepository, sourceDigest, command }) {
  const { strategyFile, capital } = command;
  const cents = typeof capital === 'number' ? Math.round(capital * 100) : NaN;
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents / 100 !== capital) {
    throw invalidInput('模拟本金须为大于零的人民币金额，最多两位小数');
  }
  const entry = strategyRepository.list().find(item => item.file === strategyFile);
  if (!entry) throw notFound('未找到所选策略文件');
  if (entry.error) throw invalidInput(entry.error);
  let strategy;
  try {
    strategy = validateStrategy(entry.config);
  } catch (error) {
    throw invalidInput(error.message);
  }
  const input = resolveBacktestInput(market);
  const ready = input.days.find(day => day.atrBefore > 0)?.date;
  if (!ready) throw invalidInput('当前行情不足以完成指标预热');
  const defaultFrom = [ready, market.requestedFrom, market.snapshotDate.slice(0, 4) + '-01-01'].filter(Boolean).sort().at(-1);
  const from = command.from ?? defaultFrom, to = command.to ?? market.snapshotDate;
  if (!validDate(from) || !validDate(to) || from < ready || from > to || to > market.snapshotDate ||
      !input.days.some(day => from <= day.date && day.date <= to)) {
    throw invalidInput(`回测日期须在 ${ready} 至 ${market.snapshotDate} 内，且包含交易日`);
  }
  const result = runBacktestReport(input, {
    strategy, capital, from, to, symbol: market.symbol, source: market.quote.source, sourceDigest,
  });
  return saveBacktestResult(backtests, { ...result, market });
}

/**
 * 保存回测结果：应用层计算结果标识、快照与回放 DTO，仓储只负责持久化。
 * 相同策略、输入、配置和快照生成相同结果 ID，重复保存保持幂等。
 */
export function saveBacktestResult(repository, { report, backtest, market }) {
  const { summary, strategy, input } = report;
  const frames = Object.fromEntries(['1d', '1h', '30m'].map(frame =>
    [frame, market.candles(frame, summary.from, summary.to)]));
  const snapshot = digest(frames);
  const id = digest({ strategy, input, execution: report.config, snapshot, summary });
  const existing = repository.get(id, market.symbol);
  if (existing) return existing.meta;
  // 撮合口径只含费用、滑点、参与率、价格笼子与成交严格性；下单时点属于策略选择，不参与同口径判定。
  const timingKeys = new Set(conservativeExecution.timingParameters ?? []);
  const caliber = Object.fromEntries(Object.entries(report.execution).filter(([key]) => !timingKeys.has(key)));
  const timing = Object.fromEntries(Object.entries(report.execution).filter(([key]) => timingKeys.has(key)));
  const meta = {
    id, strategy: strategy.id, version: strategy.version, profile: strategy.profile, symbol: market.symbol,
    from: summary.from, to: summary.to, source: market.quote.source + ' · ' + input.executionResolution,
    snapshot, timing,
    comparisonKey: digest({
      symbol: market.symbol, from: summary.from, to: summary.to, capital: summary.capital,
      input: input.digest, caliber, snapshot, engine: input.engineHash,
    }),
    metrics: {
      net: summary.liquidationNet, capital: summary.capital,
      maxDDPct: summary.maxDDPct, maxDeployed: summary.maxDeployed,
    },
    createdAt: new Date().toISOString(),
  };
  return repository.save({
    id, meta, snapshot, frames,
    result: { provenance: input, config: report.config, summary, book: mapBacktestReplay(id, backtest),
      priceWindows: backtest.priceWindows },
  });
}
