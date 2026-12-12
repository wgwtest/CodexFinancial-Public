// 策略装配：把策略文件、规则注册表、撮合适配器组合成一次可执行的回测。
// 只依赖合同、引擎和注册表，不访问文件系统、网络或 HTTP。
import { runBacktest } from './core/backtest-engine.mjs';
import { conservativeExecution } from './execution/conservative-execution.mjs';
import { ruleSets } from './rules/registry.mjs';
import { resolveStrategyConfig, validateStrategyConfig } from '../contracts/strategy-config.mjs';

/** 组合根使用的注册表：规则集合与撮合参数合同。 */
export const registry = {
  ruleSets,
  executionSchema: conservativeExecution.parameters,
};

export function validateStrategy(strategy) {
  return validateStrategyConfig(strategy, registry);
}

/** 把校验后的策略文件解析为引擎配置。策略文件不含本金，本金由运行端传入。 */
export function buildEngineConfig(strategy) {
  const resolved = resolveStrategyConfig(strategy);
  const entry = ruleSets[strategy.ruleSet];
  return {
    rules: { ...entry.defaults.rules, ...resolved.rules },
    risk: { ...entry.defaults.risk, ...resolved.risk },
    execution: { ...conservativeExecution.defaults, ...resolved.execution },
  };
}

/** 执行一次回测，返回引擎结果。本金必须由调用方显式传入。 */
export function runStrategyBacktest(input, { strategy, capital, start, end, trace = true, runtime }) {
  validateStrategy(strategy);
  if (!Number.isFinite(capital) || capital <= 0) throw new Error('回测需要大于零的模拟本金');
  return runBacktest(input, {
    config: buildEngineConfig(strategy),
    ruleSet: ruleSets[strategy.ruleSet].ruleSet,
    execution: conservativeExecution,
    capital,
    start,
    end,
    trace,
    runtime,
  });
}
