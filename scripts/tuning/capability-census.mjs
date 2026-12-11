// 能力普查：框架里有一批基线从未启用的开关（入场方式、退出方式、大盘闸门、
// regime 过滤、加仓确认、风险模式、再入场、账户风控）。这里逐个单独打开，
// 看每个开关在「两年 + 完整预热」口径下相对基线的方向与幅度。
// 目的不是找最终解，而是找出哪几个维度值得深入搜索。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import { createStrategyRepository } from '../../storage/strategy-repository.mjs';
import { validateStrategy } from '../../strategy/backtest.mjs';

const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const capitalOf = p => (p === '64' ? 157568 : 78784);

const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

function run(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const r = evaluate(strategy, symbol, profileId, window);
      rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades });
    }
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
  };
}

function profile(strategy) {
  const out = {};
  for (const [key, window] of Object.entries(WINDOWS)) out[key] = run(strategy, window);
  return out;
}

const base = profile(baseStrategy);
console.log('基线');
for (const key of Object.keys(WINDOWS)) {
  const s = base[key];
  console.log(`  ${key.padEnd(6)} 净额 ${s.net.toFixed(0).padStart(7)}  收益 ${pct(s.returnPct).padStart(7)}  回撤 ${s.worstDDPct.toFixed(2)}%  成交 ${s.trades}  最差组合 ${s.minNet.toFixed(0)}`);
}
console.log();

// 普查项：[标签, 覆盖项]
const PROBES = [
  // —— 入场方式（基线用 priorBand）——
  ['入场 washout', { rules: { betaEntry: 'washout' } }],
  ['入场 closePullback', { rules: { betaEntry: 'closePullback' } }],
  ['入场 supportTurn', { rules: { betaEntry: 'supportTurn' } }],
  ['入场 dayDip', { rules: { betaEntry: 'dayDip' } }],
  ['入场 gapReclaim', { rules: { betaEntry: 'gapReclaim' } }],
  ['入场 breakout', { rules: { betaEntry: 'breakout' } }],
  ['入场 breakoutRetest', { rules: { betaEntry: 'breakoutRetest' } }],
  // —— regime 过滤（基线 none）——
  ['regime trend', { rules: { betaRegime: 'trend' } }],
  ['regime stable', { rules: { betaRegime: 'stable' } }],
  ['regime reclaim', { rules: { betaRegime: 'reclaim' } }],
  ['regime volatility', { rules: { betaRegime: 'volatility', betaAtrCeiling: 0.05 } }],
  // —— 大盘闸门（基线未启用）——
  ['闸门 benign', { rules: { betaMarketGate: 'benign' } }],
  ['闸门 strength', { rules: { betaMarketGate: 'strength' } }],
  ['闸门 relative', { rules: { betaMarketGate: 'relative' } }],
  ['闸门 relief', { rules: { betaMarketGate: 'relief' } }],
  ['闸门 dislocation', { rules: { betaMarketGate: 'dislocation' } }],
  // —— 长期趋势闸门（基线未启用）——
  ['长闸 mild', { rules: { betaLongGate: 'mild' } }],
  ['长闸 repair', { rules: { betaLongGate: 'repair' } }],
  ['长闸 strict', { rules: { betaLongGate: 'strict' } }],
  // —— 退出方式（基线 trail）——
  ['退出 split', { risk: { betaExit: 'split', betaLockedFrac: 0.5 } }],
  ['退出 clip', { risk: { betaExit: 'clip' } }],
  ['退出 whole', { risk: { betaExit: 'whole' } }],
  // —— 加仓确认（基线 dip）——
  ['加仓 recover', { rules: { betaAddMode: 'recover' } }],
  ['加仓 feasible', { rules: { betaAddMode: 'feasible' } }],
  ['加仓 reclaim', { rules: { betaAddMode: 'reclaim' } }],
  ['加仓 priorBand', { rules: { betaAddMode: 'priorBand' } }],
  // —— 风险模式（基线 always）——
  ['风险 decay', { risk: { betaRiskMode: 'decay' } }],
  ['风险 trough', { risk: { betaRiskMode: 'trough' } }],
  // —— 再入场（基线 reclaim）——
  ['再入场 cooldown', { risk: { betaReentry: 'cooldown' } }],
  ['再入场 trend', { risk: { betaReentry: 'trend' } }],
  // —— 账户级风控（基线未启用）——
  ['账户回撤 6%', { risk: { betaAccountDrawdown: 0.06 } }],
  ['账户回撤 10%', { risk: { betaAccountDrawdown: 0.10 } }],
  ['大盘风险 4%', { risk: { betaMarketRisk: 0.04 } }],
  ['硬现金预算 5%', { risk: { betaHardCycleCash: 0.05 } }],
  // —— 弱趋势缩仓（基线未启用）——
  ['弱趋势缩仓 0.5', { rules: { betaWeakTrendScale: 0.5 } }],
  ['弱趋势缩仓 0.7', { rules: { betaWeakTrendScale: 0.7 } }],
  // —— 挂单窗口（基线 [0,3]）——
  ['窗口 [0,2,4]', { rules: { betaSlots: [0, 2, 4] } }],
  ['窗口 [0,1,3]', { rules: { betaSlots: [0, 1, 3] } }],
  ['窗口 [0,3,6]', { rules: { betaSlots: [0, 3, 6] } }],
  ['窗口 [1,4]', { rules: { betaSlots: [1, 4] } }],
  // —— 档位结构（基线三档）——
  ['两档 [.12,.20]', { rules: { betaWeights: [0.12, 0.20] } }],
  ['四档 [.07,.09,.12,.16]', { rules: { betaWeights: [0.07, 0.09, 0.12, 0.16] } }],
  // —— 冷却与期限 ——
  ['冷却 3', { risk: { betaCooldown: 3 } }],
  ['冷却 12', { risk: { betaCooldown: 12 } }],
  ['最长持有 30', { risk: { betaMaxHold: 30 } }],
  ['最长持有 90', { risk: { betaMaxHold: 90 } }],
  // —— 波动率定仓上下限 ——
  ['波动下限 0.3', { rules: { betaVolScaleFloor: 0.3 } }],
  ['波动上限 1.6', { rules: { betaVolScaleCap: 1.6 } }],
];

const results = [];
for (const [label, patch] of PROBES) {
  try {
    const p = profile(variant(patch));
    const d25 = p.y2025.net - base.y2025.net;
    const d26 = p.y2026.net - base.y2026.net;
    const dBoth = p.both.net - base.both.net;
    // 稳健性：两年都改善才算「双向占优」
    const bothBetter = d25 > 0 && d26 > 0;
    const anyBetter = d25 > 0 || d26 > 0;
    results.push({ label, patch, p, d25, d26, dBoth, bothBetter, anyBetter });
    const mark = bothBetter ? '★双向' : anyBetter ? ' 单向' : '  落后';
    console.log(`${label.padEnd(24)} ${mark}  2025 ${d25 >= 0 ? '+' : ''}${d25.toFixed(0).padStart(6)}  ` +
      `2026 ${d26 >= 0 ? '+' : ''}${d26.toFixed(0).padStart(6)}  合并 ${dBoth >= 0 ? '+' : ''}${dBoth.toFixed(0).padStart(6)}  | ` +
      `回撤 ${p.both.worstDDPct.toFixed(2)}%  成交 ${String(p.both.trades).padStart(3)}  最差组合 ${p.both.minNet.toFixed(0)}`);
  } catch (error) {
    console.log(`${label.padEnd(24)}  出错: ${error.message.slice(0, 60)}`);
  }
}

console.log();
console.log('=== 按合并增量排序（前 20）===');
results.sort((a, b) => b.dBoth - a.dBoth);
for (const r of results.slice(0, 20)) {
  console.log(`  ${r.label.padEnd(24)} 合并 ${r.dBoth >= 0 ? '+' : ''}${r.dBoth.toFixed(0).padStart(6)}  ` +
    `2025 ${r.d25 >= 0 ? '+' : ''}${r.d25.toFixed(0).padStart(6)}  2026 ${r.d26 >= 0 ? '+' : ''}${r.d26.toFixed(0).padStart(6)}  ` +
    `回撤 ${r.p.both.worstDDPct.toFixed(2)}%  ${r.bothBetter ? '★双向' : ''}`);
}

console.log();
console.log('=== 双向占优（2025 与 2026 都改善）===');
const both = results.filter(r => r.bothBetter);
if (both.length) {
  for (const r of both) {
    console.log(`  ${r.label.padEnd(24)} 合并 ${r.dBoth >= 0 ? '+' : ''}${r.dBoth.toFixed(0)}  回撤 ${base.both.worstDDPct.toFixed(2)}% -> ${r.p.both.worstDDPct.toFixed(2)}%`);
  }
} else {
  console.log('  （无）');
}
