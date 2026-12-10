import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCandidate } from './engine.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readStrategy(file) {
  const strategy = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!isObject(strategy) || typeof strategy.id !== 'string' || !strategy.id.trim() ||
      typeof strategy.version !== 'string' || !strategy.version.trim() ||
      !isObject(strategy.parameters) || !isObject(strategy.execution) ||
      !isObject(strategy.profiles) || !Object.keys(strategy.profiles).length) {
    throw new Error('策略配置需要 id、version、parameters、execution 和 profiles');
  }
  return strategy;
}

export const defaultStrategy = readStrategy(new URL('./b7-high.json', import.meta.url));

export function replay(days, { strategy = defaultStrategy, book = Object.keys(strategy.profiles)[0], from, to } = {}) {
  if (!Object.hasOwn(strategy.profiles, book)) throw new Error('配置中没有资金情景 ' + book);
  const profile = strategy.profiles[book];
  if (!isObject(profile) || !Number.isFinite(profile.capital) || profile.capital <= 0 ||
      (profile.parameters !== undefined && !isObject(profile.parameters))) {
    throw new Error('资金情景需要有效的 capital，parameters 如填写须为对象');
  }
  const parameters = { ...strategy.parameters, ...profile.parameters };
  if (Object.keys(strategy.execution).some(key => Object.hasOwn(parameters, key))) {
    throw new Error('同一参数不能同时出现在策略规则和撮合设置');
  }
  const weights = parameters.betaWeights;
  if (!Array.isArray(weights) || !weights.length ||
      weights.some(weight => !Number.isFinite(weight) || weight <= 0 || weight > 1)) {
    throw new Error('betaWeights 需要填写一组大于 0 且不超过 1 的资金比例');
  }

  const start = days.findIndex(day => !from || day.date >= from);
  const end = days.findLastIndex(day => !to || day.date <= to);
  if (start < 0 || start > end) throw new Error('回测区间内没有交易日');
  return runCandidate(days, { capital: profile.capital, start, end }, { ...parameters, ...strategy.execution });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      options: { demo: { type: 'boolean' }, config: { type: 'string' } },
      allowPositionals: true,
    });
    const [input, ...args] = values.demo ? [null, ...positionals] : positionals;
    if ((!values.demo && !input) || args.length > 3) {
      throw new Error('用法: node strategy/replay.mjs [--config 配置.json] <数据.json|--demo> [资金情景] [起始日期] [结束日期]');
    }
    const strategy = values.config ? readStrategy(values.config) : defaultStrategy;
    const [book = Object.keys(strategy.profiles)[0], from, to] = args;
    const days = values.demo
      ? (await import('../lib/demo.mjs')).demoDays
      : JSON.parse(fs.readFileSync(input, 'utf8'));
    const { config, summary, trades } = replay(days, { book, from, to, strategy });
    console.log(JSON.stringify({
      source: values.demo ? 'synthetic' : 'user-provided',
      strategy: { id: strategy.id, version: strategy.version, profile: book },
      config, summary, trades,
    }, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
