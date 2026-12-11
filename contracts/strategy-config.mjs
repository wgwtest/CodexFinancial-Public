// StrategyConfig/v2 机器合同。
// 参数按 rules、risk、execution、profiles 分组，各自独立校验；
// 不保留 v1 扁平格式读取，旧字段一律视为未知参数并拒绝。
export const STRATEGY_CONFIG_SCHEMA = 'StrategyConfig/v2';

const nonnegative = n => Number.isFinite(n) && n >= 0;
const fraction = n => nonnegative(n) && n <= 1;
const boolean = value => typeof value === 'boolean';
const count = n => Number.isInteger(n) && n >= 0;
const positiveCount = n => count(n) && n > 0;
const oneOf = (...options) => value => options.includes(value);
const slots = value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length &&
  value.every(n => count(n) && n < 8);
const text = value => typeof value === 'string' && value.trim().length > 0;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const validators = { nonnegative, fraction, boolean, count, positiveCount, oneOf, slots, text };

export function parameterSchema(groups) {
  return Object.fromEntries(groups.flatMap(([validate, keys]) =>
    keys.trim().split(/\s+/).map(key => [key, validate])));
}

export function validateParameterGroup(values, schema, location) {
  if (values === undefined) return;
  if (!isObject(values)) throw new Error(location + ' 需要是对象');
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(schema, key)) throw new Error(location + ' 中有未知参数 ' + key);
    if (!schema[key](value)) throw new Error(location + '.' + key + ' 的值无效');
  }
}

const TOP_LEVEL = ['schema', 'id', 'version', 'ruleSet', 'rules', 'risk', 'execution', 'profiles'];
const PROFILE_KEYS = ['capital', 'rules', 'risk', 'execution'];

/**
 * 校验 StrategyConfig/v2。
 * @param {object} config 待校验的策略文件
 * @param {{ruleSets: Record<string, {parameters: {rules: object, risk: object}}>, executionSchema: object}} registry
 */
export function validateStrategyConfig(config, registry) {
  if (!isObject(config)) throw new Error('策略文件需要是对象');
  if (config.schema !== STRATEGY_CONFIG_SCHEMA) {
    throw new Error('策略文件 schema 必须是 ' + STRATEGY_CONFIG_SCHEMA);
  }
  if (!text(config.id) || !text(config.version)) throw new Error('策略文件需要 id 和 version');
  const extra = Object.keys(config).find(key => !TOP_LEVEL.includes(key));
  if (extra) throw new Error('策略文件中有未知字段 ' + extra);
  if (!text(config.ruleSet) || !Object.hasOwn(registry.ruleSets, config.ruleSet)) {
    throw new Error('未知的策略规则模块 ' + config.ruleSet);
  }
  const { rules: rulesSchema, risk: riskSchema } = registry.ruleSets[config.ruleSet].parameters;
  validateParameterGroup(config.rules, rulesSchema, 'rules');
  validateParameterGroup(config.risk, riskSchema, 'risk');
  validateParameterGroup(config.execution, registry.executionSchema, 'execution');
  if (!isObject(config.profiles) || !Object.keys(config.profiles).length) {
    throw new Error('策略文件需要至少一个资金情景');
  }
  for (const [id, profile] of Object.entries(config.profiles)) {
    if (!isObject(profile) || !Number.isFinite(profile.capital) || profile.capital <= 0 ||
        Object.keys(profile).some(key => !PROFILE_KEYS.includes(key))) {
      throw new Error('资金情景 ' + id + ' 需要有效的 capital 和可选的 rules、risk、execution');
    }
    validateParameterGroup(profile.rules, rulesSchema, 'profiles.' + id + '.rules');
    validateParameterGroup(profile.risk, riskSchema, 'profiles.' + id + '.risk');
    validateParameterGroup(profile.execution, registry.executionSchema, 'profiles.' + id + '.execution');
  }
  return config;
}

/** 把策略文件与资金情景合并为引擎可直接使用的分组配置。 */
export function resolveStrategyConfig(config, profileId) {
  if (!Object.hasOwn(config.profiles, profileId)) throw new Error('策略文件中没有资金情景 ' + profileId);
  const profile = config.profiles[profileId];
  const merge = key => ({ ...(config[key] ?? {}), ...(profile[key] ?? {}) });
  return {
    id: config.id,
    version: config.version,
    ruleSet: config.ruleSet,
    capital: profile.capital,
    rules: merge('rules'),
    risk: merge('risk'),
    execution: merge('execution'),
  };
}
