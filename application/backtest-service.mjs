import { tradingPolicy } from '../contracts/trading-policy.mjs';
// 回测应用服务：编排输入转换、引擎执行、报告装配与结果保存。
// 不访问文件系统、不依赖 HTTP，也不导入仓储实现；配置、源码指纹与仓储都由组合根注入。
import { runStrategyBacktest, validateStrategy } from '../strategy/backtest.mjs';
import { assertCapital, checkFields } from '../contracts/run-request.mjs';
import { ruleSets } from '../strategy/rules/registry.mjs';
import { conservativeExecution } from '../strategy/execution/conservative-execution.mjs';
import { toBacktestInput, validateBacktestDays } from '../market/adapters/backtest-input.mjs';
import { digest } from '../shared/digest.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { invalidInput, notFound } from './errors.mjs';

/** 引擎溯源文件：账本、引擎、撮合适配器与共享价格函数。 */
export const ENGINE_FILES = [
  'strategy/core/backtest-engine.mjs',
  'strategy/core/portfolio-ledger.mjs',
  'strategy/core/settlement.mjs',
  'contracts/trading-policy.mjs',
  'strategy/contracts/rule-set.mjs',
  'strategy/contracts/decision-trace.mjs',
  'strategy/contracts/state-graph.mjs',
  'strategy/contracts/execution.mjs',
  'strategy/backtest.mjs',
  'contracts/strategy-config.mjs',
  'contracts/run-request.mjs',
  'market/adapters/backtest-input.mjs',
  'market/adapters/normalize-market.mjs',
  'strategy/execution/conservative-execution.mjs',
  'shared/pricing.mjs',
];

/** 把行情快照转换为回测输入。 */
export function resolveBacktestInput(market) {
  if (market.synthetic) return { schema: 'BacktestInput/v1', symbol: market.symbol, days: market.days };
  return toBacktestInput(market);
}

/** 在已转换的交易日上运行回测并返回引擎结果。 */
export function runBacktest(input, request) {
  checkFields(request, ['strategy', 'capital', 'from', 'to']);
  const { strategy, capital, from, to } = request;
  assertCapital(capital);
  validateStrategy(strategy);
  if (input?.schema !== 'BacktestInput/v1') throw new Error('回测输入版本无效');
  const days = input.days;
  validateBacktestDays(days);
  if ((from !== undefined && (!validDate(from) || from < days[0].date)) ||
      (to !== undefined && (!validDate(to) || to > days.at(-1).date))) {
    throw new Error('回测日期超出行情覆盖区间');
  }
  const start = days.findIndex(day => !from || day.date >= from);
  const end = days.findLastIndex(day => !to || day.date <= to);
  if (start < 0 || start > end) throw new Error('回测区间内没有交易日');
  if (ruleSets[strategy.ruleSet].ruleSet.requiresATR && days.slice(start, end + 1).some(day => !(day.atrBefore > 0))) {
    throw new Error('回测区间缺少已完成交易日的 ATR 预热数据');
  }
  if (!input.symbol) throw new Error('缺少证券代码');
  return runStrategyBacktest(days, { strategy, capital, start, end, symbol: input.symbol });
}

/**
 * 运行回测并装配可持久化的报告。
 * @param {object} input BacktestInput/v1
 * @param {object} options
 * @param {(files: string[]) => string} options.sourceDigest 源码指纹端口
 */
export function runBacktestReport(input, request) {
  checkFields(request, ['strategy', 'capital', 'from', 'to', 'source', 'symbol', 'sourceDigest']);
  const { strategy, capital, from, to, source, symbol = input.symbol, sourceDigest } = request;
  if (symbol !== input.symbol) throw new Error('报告与行情证券代码不一致');
  const backtest = runBacktest(input, { strategy, capital, from, to });
  const { config, summary, trades } = backtest;
  const sessions = input.days.filter(day => day.date <= summary.to);
  const active = sessions.filter(day => day.date >= summary.from);
  const bars = active.flatMap(day => day.b);
  const tradingRules = [];
  for (const day of active) {
    const { board, percent } = tradingPolicy(symbol, day);
    if (tradingRules.at(-1)?.percent !== percent) tradingRules.push({ from: day.date, board, percent });
  }
  const fine = config.execution.fineExecution ? bars.filter(bar => bar.fine?.length).length : 0;
  const effectiveExecution = Object.fromEntries(Object.keys(conservativeExecution.parameters).sort()
    .filter(key => Object.hasOwn(config.execution, key)).map(key => [key, config.execution[key]]));
  const executionResolution = fine === bars.length ? '5分钟撮合' :
    fine ? '5分钟与30分钟混合撮合' : '30分钟撮合';
  return {
    backtest,
    sessions,
    report: {
      source,
      strategy: { id: strategy.id, version: strategy.version,
        rules: strategy.ruleSet },
      input: {
        symbol, digest: digest(sessions), engineHash: sourceDigest(ENGINE_FILES),
        rulesHash: sourceDigest(ruleSets[strategy.ruleSet].files.map(file => 'strategy/' + file)),
        rangeDifferences: input.rangeDifferences?.filter(row => row.date <= summary.to) ?? [],
        quality: input.quality ? {
          riskFlagsAvailable: input.quality.riskFlagsAvailable,
          missingBenchmark: input.quality.missingBenchmark.filter(date => date <= summary.to),
          volumeDifferences: input.quality.volumeDifferences.filter(row => row.date <= summary.to),
        } : null,
        tradingRules, executionResolution, bars: bars.length, fineBars: fine,
      },
      config, execution: effectiveExecution, summary, trades,
    },
  };
}

export function marketRange(input, strategy, market, { from: requestedFrom, to: requestedTo }) {
  const ready = input.days.find(day => !ruleSets[strategy.ruleSet].ruleSet.requiresATR || day.atrBefore > 0)?.date;
  if (!ready) throw invalidInput('当前行情不足以完成指标预热');
  const defaultFrom = [ready, market.requestedFrom, market.snapshotDate.slice(0, 4) + '-01-01'].filter(Boolean).sort().at(-1);
  const from = requestedFrom === undefined ? defaultFrom : requestedFrom;
  const to = requestedTo === undefined ? market.snapshotDate : requestedTo;
  if (!validDate(from) || !validDate(to) || from < ready || from > to || to > market.snapshotDate ||
      !input.days.some(day => from <= day.date && day.date <= to)) {
    throw invalidInput(`回测日期须在 ${ready} 至 ${market.snapshotDate} 内，且包含交易日`);
  }
  return { from, to };
}

/** 由网页提交策略、区间与模拟本金，使用当前市场缓存运行回测。 */
export function runCapitalBacktest({ market, backtests, strategyRepository, sourceDigest, command }) {
  const { strategyFile, capital } = command;
  try {
    checkFields(command, ['strategyFile', 'capital', 'from', 'to']);
    assertCapital(capital);
  } catch (error) {
    throw invalidInput(error.message);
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
  const { from, to } = marketRange(input, strategy, market, command);
  const result = runBacktestReport(input, {
    strategy, capital, from, to, symbol: market.symbol, source: market.quote.source, sourceDigest,
  });
  return saveBacktestResult(backtests, { ...result, market });
}

/**
 * 保存回测结果：应用层计算结果标识、快照与回放 DTO，仓储只负责持久化。
 * 相同策略、输入、配置和快照生成相同结果 ID，重复保存保持幂等。
 */
export function saveBacktestResult(repository, { report, backtest, market, sessions }) {
  const { summary, strategy, input } = report;
  const frames = Object.fromEntries(['1d', '1h', '30m'].map(frame =>
    [frame, market.candles(frame, summary.from, summary.to)]));
  const snapshot = digest(frames);
  // 撮合口径只含费用、滑点、参与率、价格笼子与成交严格性；下单时点属于策略选择，不参与同口径判定。
  const timingKeys = new Set(conservativeExecution.timingParameters ?? []);
  const caliber = Object.fromEntries(Object.entries(report.execution).filter(([key]) => !timingKeys.has(key)));
  const timing = Object.fromEntries(Object.entries(report.execution).filter(([key]) => timingKeys.has(key)));
  const strategyHash = digest({ strategy, rules: report.config.rules, risk: report.config.risk,
    timing, rulesHash: input.rulesHash });
  const id = digest({ strategyHash, input, caliber, snapshot, capital: summary.capital, from: summary.from, to: summary.to });
  if (digest(sessions) !== input.digest || market.symbol !== input.symbol) throw new Error('保存的输入与报告不符');
  const { config, ...facts } = backtest;
  const factsHash = digest(facts);
  const existing = repository.get(id, market.symbol);
  if (repository.has(id) && !existing) throw new Error('已存回测文件校验失败，拒绝覆盖');
  if (existing) {
    if (!repository.candles(id, market.symbol, '1d')) throw new Error('已存快照校验失败，拒绝覆盖');
    if (existing.meta.factsHash !== factsHash) throw new Error('相同输入的回测结果不一致');
    return existing.meta;
  }
  const meta = {
    id, strategy: strategy.id, version: strategy.version, strategyHash, factsHash, symbol: market.symbol,
    from: summary.from, to: summary.to, source: market.quote.source + ' · ' + input.executionResolution,
    snapshot, timing,
    comparisonKey: digest({
      symbol: market.symbol, from: summary.from, to: summary.to, capital: summary.capital,
      input: input.digest, caliber, snapshot, engine: input.engineHash,
    }),
    metrics: {
      liquidationNet: summary.liquidationNet, liquidationReturnPct: summary.liquidationReturnPct,
      markedNet: summary.markedNet, markedReturnPct: summary.markedReturnPct, capital: summary.capital,
      maxDDPct: summary.maxDDPct, maxDeployed: summary.maxDeployed,
    },
    createdAt: new Date().toISOString(),
  };
  return repository.save({
    id, meta, snapshot, frames,
    result: { provenance: input, config, sessions, facts },
  });
}
