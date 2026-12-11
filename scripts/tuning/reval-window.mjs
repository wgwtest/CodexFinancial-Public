// 新窗口下的维度重估 + 回撤修复。
// 窗口改为 slots[0,1] delay 2 后，其它维度的最优值可能翻转（能力普查是配旧窗口做的）。
// 重点：窗口方案收益大幅提升但回撤在 2025 全面恶化，这里专门找能修掉回撤的维度。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};
const WIN = { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } };

function agg(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    const r = evaluate(strategy, symbol, profileId, window);
    rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades, maxDeployedPct: r.maxDeployedPct });
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  return {
    rows, net, returnPct: net / capital * 100,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    meanDDPct: rows.reduce((s, r) => s + r.maxDDPct, 0) / rows.length,
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
  };
}

function check(patch) {
  const strategy = variant({ rules: { ...WIN.rules, ...(patch.rules ?? {}) }, risk: patch.risk ?? {}, execution: { ...WIN.execution, ...(patch.execution ?? {}) } });
  const r = {};
  const base = {};
  for (const [k, w] of Object.entries(WINDOWS)) { r[k] = agg(strategy, w); base[k] = agg(baseStrategy, w); }
  let worse = 0, ddWorse = 0;
  for (let i = 0; i < 4; i++) for (const k of ['y2025', 'y2026']) {
    if (r[k].rows[i].net < base[k].rows[i].net - 1e-6) worse++;
    if (r[k].rows[i].maxDDPct > base[k].rows[i].maxDDPct + 1e-6) ddWorse++;
  }
  return {
    ...r, worse, ddWorse,
    d25: r.y2025.net - base.y2025.net, d26: r.y2026.net - base.y2026.net, dBoth: r.both.net - base.both.net,
    bothBetter: r.y2025.net > base.y2025.net && r.y2026.net > base.y2026.net,
  };
}

const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = agg(baseStrategy, w);
const winOnly = check({});
console.log('基线      合并 ' + base.both.net.toFixed(0) + '  回撤 ' + base.both.worstDDPct.toFixed(2) + '%  成交 ' + base.both.trades);
console.log('仅窗口    合并 ' + winOnly.both.net.toFixed(0) + '  回撤 ' + winOnly.both.worstDDPct.toFixed(2) + '%  变差 ' + winOnly.worse + '/8  回撤恶化 ' + winOnly.ddWorse + '/8');
console.log();

const fmt = (r, extra = '') => `  合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
  `2025 ${(r.d25 >= 0 ? '+' : '') + r.d25.toFixed(0).padStart(6)}  2026 ${(r.d26 >= 0 ? '+' : '') + r.d26.toFixed(0).padStart(6)}  ` +
  `回撤 ${r.both.worstDDPct.toFixed(2)}%  均值 ${r.both.meanDDPct.toFixed(2)}%  成交 ${String(r.both.trades).padStart(3)}  ` +
  `变差 ${r.worse}/8  回撤恶化 ${r.ddWorse}/8  ${r.bothBetter ? '★' : ''}${extra}`;

// 维度重估：配新窗口重新普查
const PROBES = [
  ['大盘闸门 benign', { rules: { betaMarketGate: 'benign' } }],
  ['大盘闸门 strength', { rules: { betaMarketGate: 'strength' } }],
  ['大盘闸门 relative', { rules: { betaMarketGate: 'relative' } }],
  ['大盘闸门 relief', { rules: { betaMarketGate: 'relief' } }],
  ['regime trend', { rules: { betaRegime: 'trend' } }],
  ['regime stable', { rules: { betaRegime: 'stable' } }],
  ['regime reclaim', { rules: { betaRegime: 'reclaim' } }],
  ['加仓 recover', { rules: { betaAddMode: 'recover' } }],
  ['加仓 feasible', { rules: { betaAddMode: 'feasible' } }],
  ['加仓 reclaim', { rules: { betaAddMode: 'reclaim' } }],
  ['退出 split', { risk: { betaExit: 'split', betaLockedFrac: 0.5 } }],
  ['退出 clip', { risk: { betaExit: 'clip' } }],
  ['退出 whole', { risk: { betaExit: 'whole' } }],
  ['再入场 cooldown', { risk: { betaReentry: 'cooldown' } }],
  ['再入场 trend', { risk: { betaReentry: 'trend' } }],
  ['风险 decay', { risk: { betaRiskMode: 'decay' } }],
  ['风险 trough', { risk: { betaRiskMode: 'trough' } }],
  ['弱趋势缩仓 0.7', { rules: { betaWeakTrendScale: 0.7 } }],
  ['弱趋势缩仓 0.85', { rules: { betaWeakTrendScale: 0.85 } }],
];

console.log('=== 一、维度重估（配新窗口）===');
const reval = [];
for (const [label, patch] of PROBES) {
  try {
    const r = check(patch);
    reval.push({ label, r });
    const vsWin = r.both.net - winOnly.both.net;
    console.log(`  ${label.padEnd(20)} 较仅窗口 ${(vsWin >= 0 ? '+' : '') + vsWin.toFixed(0).padStart(6)}  ` +
      `合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
      `回撤 ${r.both.worstDDPct.toFixed(2)}%  回撤恶化 ${r.ddWorse}/8  变差 ${r.worse}/8  ${r.bothBetter ? '★双向' : ''}`);
  } catch (e) {
    console.log(`  ${label.padEnd(20)} 出错: ${e.message.slice(0, 50)}`);
  }
}
console.log();

// 回撤修复专项
const DD_PROBES = [
  ['止损 8%', { risk: { betaStopPct: 0.08 } }],
  ['止损 9.5%', { risk: { betaStopPct: 0.095 } }],
  ['止损 13%', { risk: { betaStopPct: 0.13 } }],
  ['周期预算 6%', { risk: { betaCycleBudget: 0.06 } }],
  ['周期预算 9%', { risk: { betaCycleBudget: 0.09 } }],
  ['跟踪 1.4', { risk: { betaTrailATR: 1.4 } }],
  ['跟踪 1.5', { risk: { betaTrailATR: 1.5 } }],
  ['跟踪 1.8', { risk: { betaTrailATR: 1.8 } }],
  ['跟踪 2.0', { risk: { betaTrailATR: 2.0 } }],
  ['尾仓保护关闭', { risk: { betaProtectTail: false } }],
  ['尾部上限 3', { risk: { betaTailCapATR: 3 } }],
  ['尾部上限 5', { risk: { betaTailCapATR: 5 } }],
  ['尾仓天数 16', { risk: { betaTailDays: 16 } }],
  ['尾仓天数 32', { risk: { betaTailDays: 32 } }],
  ['账户回撤 5%', { risk: { betaAccountDrawdown: 0.05 } }],
  ['账户回撤 8%', { risk: { betaAccountDrawdown: 0.08 } }],
  ['硬现金 4%', { risk: { betaHardCycleCash: 0.04 } }],
  ['硬现金 6%', { risk: { betaHardCycleCash: 0.06 } }],
  ['压力下跌 15%', { risk: { betaStressDrop: 0.15 } }],
  ['压力下跌 22%', { risk: { betaStressDrop: 0.22 } }],
  ['最大占用 36%', { risk: { betaMaxExposure: 0.36 } }],
  ['最大占用 40%', { risk: { betaMaxExposure: 0.40 } }],
  ['最短伤害年龄 2', { risk: { betaDamageMinAge: 2 } }],
  ['最短伤害年龄 6', { risk: { betaDamageMinAge: 6 } }],
];

console.log('=== 二、回撤修复专项（配新窗口）===');
console.log('目标：回撤恶化单元数下降，且收益不明显损失');
console.log('  （参照：仅窗口 合并 +' + winOnly.dBoth.toFixed(0) + '  回撤恶化 ' + winOnly.ddWorse + '/8）');
console.log();
const ddFix = [];
for (const [label, patch] of DD_PROBES) {
  try {
    const r = check(patch);
    ddFix.push({ label, r });
    const vsWin = r.dBoth - winOnly.dBoth;
    const ddDelta = r.ddWorse - winOnly.ddWorse;
    const mark = ddDelta < 0 && vsWin > -3000 ? '★修复' : ddDelta < 0 ? ' 修但损收益' : '';
    console.log(`  ${label.padEnd(18)} 较仅窗口 ${(vsWin >= 0 ? '+' : '') + vsWin.toFixed(0).padStart(6)}  ` +
      `合并 ${(r.dBoth >= 0 ? '+' : '') + r.dBoth.toFixed(0).padStart(6)}  ` +
      `回撤 ${r.both.worstDDPct.toFixed(2)}%  均值 ${r.both.meanDDPct.toFixed(2)}%  ` +
      `恶化 ${r.ddWorse}/8 (${ddDelta >= 0 ? '+' : ''}${ddDelta})  变差 ${r.worse}/8  ${mark}`);
  } catch (e) {
    console.log(`  ${label.padEnd(18)} 出错: ${e.message.slice(0, 50)}`);
  }
}
console.log();

console.log('=== 三、联合：窗口 + 最佳回撤修复项 ===');
const fixes = ddFix.filter(f => f.r.ddWorse < winOnly.ddWorse && f.r.bothBetter)
  .sort((a, b) => (a.r.ddWorse - b.r.ddWorse) || (b.r.dBoth - a.r.dBoth));
if (fixes.length) {
  for (const f of fixes.slice(0, 8)) {
    console.log(`  ${f.label.padEnd(18)} 合并 ${(f.r.dBoth >= 0 ? '+' : '') + f.r.dBoth.toFixed(0).padStart(6)}  ` +
      `2025 ${(f.r.d25 >= 0 ? '+' : '') + f.r.d25.toFixed(0).padStart(6)}  2026 ${(f.r.d26 >= 0 ? '+' : '') + f.r.d26.toFixed(0).padStart(6)}  ` +
      `回撤 ${f.r.both.worstDDPct.toFixed(2)}%  恶化 ${f.r.ddWorse}/8  变差 ${f.r.worse}/8`);
  }
} else {
  console.log('  （无）');
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/reval.json', JSON.stringify({
  windowOnly: { net: winOnly.both.net, worstDDPct: winOnly.both.worstDDPct, worse: winOnly.worse, ddWorse: winOnly.ddWorse },
  reval: reval.map(x => ({ label: x.label, net: x.r.both.net, worstDDPct: x.r.both.worstDDPct, worse: x.r.worse, ddWorse: x.r.ddWorse, dBoth: x.r.dBoth })),
  ddFix: ddFix.map(x => ({ label: x.label, net: x.r.both.net, worstDDPct: x.r.both.worstDDPct, meanDDPct: x.r.both.meanDDPct, worse: x.r.worse, ddWorse: x.r.ddWorse, dBoth: x.r.dBoth })),
}, null, 1));
console.log();
console.log('saved reval.json');
