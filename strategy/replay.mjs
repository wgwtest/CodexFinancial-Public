import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCandidate } from './engine.mjs';
import { executionParameters, validateParameters } from './parameters.mjs';
import { ruleSets } from './rules.mjs';
import { prepareBacktestDays, validateBacktestDays } from '../lib/backtest-data.mjs';
import { digest, backtestStore } from '../lib/backtest-results.mjs';
import { marketCatalog } from '../lib/market.mjs';
import { marketDirectory, backtestDirectory, personalDirectory, openBacktestDirectory } from '../lib/storage.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateStrategy(strategy) {
  if (!isObject(strategy) || typeof strategy.id !== 'string' || !strategy.id.trim() ||
      typeof strategy.version !== 'string' || !strategy.version.trim() ||
      !isObject(strategy.parameters) || !isObject(strategy.execution) ||
      !isObject(strategy.profiles) || !Object.keys(strategy.profiles).length) {
    throw new Error('策略配置需要 id、version、parameters、execution 和 profiles');
  }
  const extra = Object.keys(strategy).find(key => !['id','version','rules','parameters','execution','profiles'].includes(key));
  if (extra) throw new Error('策略配置中有未知字段 ' + extra);
  const rule = strategy.rules ?? 'ladder';
  if (!Object.hasOwn(ruleSets, rule)) throw new Error('未知的策略规则模块 ' + rule);
  const { parameters } = ruleSets[rule];
  const compatibility = { betaPriceCage: executionParameters.betaPriceCage };
  validateParameters(strategy.parameters, [parameters, compatibility], 'parameters');
  validateParameters(strategy.execution, [executionParameters], 'execution');
  for (const [id, profile] of Object.entries(strategy.profiles)) {
    if (!isObject(profile) || !Number.isFinite(profile.capital) || profile.capital <= 0 ||
        (profile.parameters !== undefined && !isObject(profile.parameters)) ||
        Object.keys(profile).some(key => key !== 'capital' && key !== 'parameters')) {
      throw new Error('资金情景 ' + id + ' 需要有效的 capital 和可选 parameters');
    }
    validateParameters(profile.parameters ?? {}, [parameters, compatibility], 'profiles.' + id + '.parameters');
  }
  return strategy;
}

export function readStrategy(file) {
  return validateStrategy(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
}

export const defaultStrategy = readStrategy(new URL('./b7-high.json', import.meta.url));

export function replay(days, { strategy = defaultStrategy, book = Object.keys(strategy.profiles)[0], from, to } = {}) {
  validateStrategy(strategy);
  validateBacktestDays(days);
  if (!Object.hasOwn(strategy.profiles, book)) throw new Error('配置中没有资金情景 ' + book);
  const profile = strategy.profiles[book];
  const parameters = { ...strategy.parameters, ...profile.parameters };
  if (Object.keys(strategy.execution).some(key => Object.hasOwn(parameters, key))) {
    throw new Error('同一参数不能同时出现在策略规则和撮合设置');
  }
  if (ruleSets[strategy.rules ?? 'ladder'].parameters.betaWeights && !parameters.betaWeights) {
    throw new Error('阶梯策略需配置 betaWeights');
  }

  const start = days.findIndex(day => !from || day.date >= from);
  const end = days.findLastIndex(day => !to || day.date <= to);
  if (start < 0 || start > end) throw new Error('回测区间内没有交易日');
  if (days.slice(start, end + 1).some(day => !(day.atrBefore > 0))) {
    throw new Error('回测区间缺少已完成交易日的 ATR 预热数据');
  }
  const rule = ruleSets[strategy.rules ?? 'ladder'];
  return runCandidate(days, { capital: profile.capital, start, end },
    { ...parameters, ...strategy.execution }, { rules: rule.hooks });
}

export function runReport(days, { book, from, to, strategy, source, symbol }) {
  const backtest = replay(days, { book, from, to, strategy });
  const { config, summary, trades } = backtest;
  const bars = days.filter(day => day.date >= summary.from && day.date <= summary.to).flatMap(day => day.b);
  const fine = config.fineExecution ? bars.filter(bar => bar.fine?.length).length : 0;
  const effectiveExecution = Object.fromEntries(Object.keys(executionParameters).sort()
    .filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
  const executionResolution = fine === bars.length ? '5分钟撮合' :
    fine ? '5分钟与30分钟混合撮合' : '30分钟撮合';
  const fileDigest = files => digest(files.map(file =>
    fs.readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')));
  const engineHash = fileDigest(['../lib/backtest-data.mjs', 'engine.mjs', 'execution.mjs', 'pricing.mjs']);
  const rulesHash = fileDigest(ruleSets[strategy.rules ?? 'ladder'].files);
  return {
    backtest,
    report: {
      source, strategy: { id: strategy.id, version: strategy.version, profile: book, rules: strategy.rules ?? 'ladder' },
      input: { symbol, digest: digest(days), engineHash, rulesHash, executionResolution, bars: bars.length, fineBars: fine },
      config, execution: effectiveExecution, summary, trades,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      options: { demo: { type: 'boolean' }, config: { type: 'string' }, symbol: { type: 'string' }, save: { type: 'boolean' } },
      allowPositionals: true,
    });
    const namedMarket = values.demo ? 'DEMO' : values.symbol;
    const [input, ...args] = namedMarket ? [null, ...positionals] : positionals;
    if ((!namedMarket && !input) || args.length > 3 || values.demo && values.symbol || values.save && !namedMarket) {
      throw new Error('用法: npm run replay -- [--config 配置.json] <数据.json|--demo|--symbol 股票代码> [资金情景] [起始日期] [结束日期] [--save]');
    }
    const strategy = values.config ? readStrategy(values.config) : defaultStrategy;
    const [book = Object.keys(strategy.profiles)[0], requestedStart, to] = args;
    const market = namedMarket && marketCatalog(marketDirectory).get(namedMarket);
    if (namedMarket && !market) throw new Error(namedMarket + ' 尚无行情缓存，请先同步');
    const days = market
      ? market.synthetic ? market.days : prepareBacktestDays(market)
      : JSON.parse(fs.readFileSync(input, 'utf8'));
    const from = requestedStart ?? market?.requestedFrom;
    const source = market ? market.synthetic ? 'synthetic' : market.quote.source : 'user-provided';
    const { report, backtest } = runReport(days, { book, from, to, strategy, source, symbol: market?.symbol });
    if (values.save) {
      const directory = openBacktestDirectory(backtestDirectory, marketDirectory, personalDirectory);
      report.saved = backtestStore(directory).save(report, market, backtest);
    }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
