// 规则注册表：引擎通过注册表选择规则实现，不直接导入任何具体规则。
import { ladderRuleSet } from './ladder/ladder-rule-set.mjs';
import { holdRuleSet } from './fixtures/hold-rule-set.mjs';

export const ruleSets = {
  ladder: {
    ruleSet: ladderRuleSet,
    parameters: ladderRuleSet.parameters,
    defaults: ladderRuleSet.defaults,
    files: ['rules/ladder/ladder-rule-set.mjs', 'rules/ladder/parameters.mjs'],
  },
  hold: {
    ruleSet: holdRuleSet,
    parameters: holdRuleSet.parameters,
    defaults: holdRuleSet.defaults,
    files: ['rules/fixtures/hold-rule-set.mjs'],
  },
};
