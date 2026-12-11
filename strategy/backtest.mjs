// 策略装配：把策略文件、规则注册表、撮合适配器组合成一次可执行的回测。
// 只依赖合同、引擎和注册表，不访问文件系统、网络或 HTTP。
import { runBacktest } from './core/backtest-engine.mjs';
import { conservativeExecution } from './execution/conservative-execution.mjs';
import { ruleSets } from './rules/registry.mjs';
import { legacyReplayPresets } from './legacy-replay-presets.mjs';
import { resolveStrategyConfig, validateStrategyConfig } from '../contracts/strategy-config.mjs';

/** 组合根使用的注册表：规则集合与撮合参数合同。 */
export const registry = {
  ruleSets,
  executionSchema: conservativeExecution.parameters,
};

export function validateStrategy(strategy) {
  return validateStrategyConfig(strategy, registry);
}

function replayPreset(strategy, profileId) {
  const presets = legacyReplayPresets(strategy);
  if (!Object.hasOwn(presets, profileId)) throw new Error('未找到历史资金档 ' + profileId);
  return presets[profileId];
}

/** 把校验后的策略文件解析为引擎配置。指定历史档位时合并其规则覆盖。 */
export function buildEngineConfig(strategy, profileId) {
  const resolved = resolveStrategyConfig(strategy, profileId === undefined ? undefined : replayPreset(strategy, profileId));
  const entry = ruleSets[strategy.ruleSet];
  return {
    rules: { ...entry.defaults.rules, ...resolved.rules },
    risk: { ...entry.defaults.risk, ...resolved.risk },
    execution: { ...conservativeExecution.defaults, ...resolved.execution },
  };
}

/** 执行一次回测，返回引擎结果。 */
export function runStrategyBacktest(input, { strategy, capital, profileId, start, end, trace = true, runtime }) {
  validateStrategy(strategy);
  const legacy = capital === undefined && profileId !== undefined;
  const initialCapital = legacy ? replayPreset(strategy, profileId).capital : capital;
  if (!Number.isFinite(initialCapital) || initialCapital <= 0) throw new Error('回测需要大于零的模拟本金');
  const config = buildEngineConfig(strategy, legacy ? profileId : undefined);
  return runBacktest(input, {
    config,
    ruleSet: ruleSets[strategy.ruleSet].ruleSet,
    execution: conservativeExecution,
    capital: initialCapital,
    start,
    end,
    trace,
    runtime,
  });
}
