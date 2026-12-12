// 策略装配：把策略文件、规则注册表、撮合适配器组合成一次可执行的回测。
// 只依赖合同、引擎和注册表，不访问文件系统、网络或 HTTP。
import { runBacktest } from './core/backtest-engine.mjs';
import { conservativeExecution } from './execution/conservative-execution.mjs';
import { ruleSets } from './rules/registry.mjs';
import { assertCapital, checkFields } from '../contracts/run-request.mjs';
import { validateStrategyConfig } from '../contracts/strategy-config.mjs';

/** 组合根使用的注册表：规则集合与撮合参数合同。 */
export const registry = {
  ruleSets,
  executionSchema: conservativeExecution.parameters,
};

export function validateStrategy(strategy) {
  return validateStrategyConfig(strategy, registry);
}

export function buildEngineConfig(strategy) {
  validateStrategy(strategy);
  const entry = ruleSets[strategy.ruleSet];
  return {
    rules: { ...entry.defaults.rules, ...strategy.rules },
    risk: { ...entry.defaults.risk, ...strategy.risk },
    execution: { ...conservativeExecution.defaults, ...strategy.execution },
  };
}

/** 执行一次回测，返回引擎结果。 */
export function runStrategyBacktest(input, options) {
  checkFields(options, ['strategy', 'symbol', 'capital', 'start', 'end', 'trace', 'runtime']);
  const { strategy, capital, start, end, trace = true, runtime } = options;
  assertCapital(capital);
  const config = buildEngineConfig(strategy);
  return runBacktest(input, {
    config, symbol: options.symbol,
    ruleSet: ruleSets[strategy.ruleSet].ruleSet,
    execution: conservativeExecution,
    capital,
    start,
    end,
    trace,
    runtime,
  });
}
