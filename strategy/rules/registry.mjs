// 插件装配点。未安装的阶梯规则不影响其他插件，已安装插件的内部错误仍向上报告。
import { holdRuleSet } from './fixtures/hold-rule-set.mjs';
import { fixedRuleSet } from './fixtures/fixed-rule-set.mjs';
import { assertRuleSet } from '../contracts/rule-set.mjs';

const entries = Object.create(null);
function register(ruleSet, files, workflow) {
  assertRuleSet(ruleSet);
  const { id, parameters, defaults } = ruleSet;
  if (Object.hasOwn(entries, id)) throw new Error('重复规则 ' + id);
  entries[id] = Object.freeze({ ruleSet, parameters, defaults, files, workflow });
}

const hold = 'rules/fixtures/hold-rule-set.mjs';
register(holdRuleSet, [hold]);
register(fixedRuleSet, [hold, 'rules/fixtures/fixed-rule-set.mjs']);
try {
  const { ladderRuleSet } = await import('./ladder/ladder-rule-set.mjs');
  const { ladderFlow } = await import('./ladder/workflow.mjs');
  register(ladderRuleSet, ['rules/ladder/ladder-rule-set.mjs', 'rules/ladder/parameters.mjs',
    'rules/ladder/conditions.mjs', 'rules/ladder/decision-observer.mjs', 'rules/ladder/state-observer.mjs'], ladderFlow);
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' ||
      error.url !== new URL('./ladder/ladder-rule-set.mjs', import.meta.url).href) throw error;
}
export const ruleSets = Object.freeze(entries);
