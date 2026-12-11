// 历史回测复现参数，只在显式请求旧资金档时使用。
const legacyStrategyIds = new Set(['B7-High', 'B7-High-Window', 'B7-High-TunedA', 'B7-High-TunedB']);
const presets = {
  '32': { capital: 78784, rules: { betaWeights: [.115, .145, .19] } },
  '64': { capital: 157568, rules: { betaWeights: [.1075, .145, .19] } },
};

export function legacyReplayPresets(strategy) {
  return strategy.profiles ?? (strategy.ruleSet === 'ladder' && legacyStrategyIds.has(strategy.id)
    ? structuredClone(presets) : {});
}
