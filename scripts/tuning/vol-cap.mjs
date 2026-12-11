// 波动率定仓上限边界外探查 + 杠杆效应检验。
// betaVolScaleCap 单调上升且 1.8 已到搜索边界，需要看边界外。
// 关键判别：若提高上限只是等比例放大仓位，那「收益增加」不是策略改进而是杠杆。
// 用三个指标检验：每单位最大占用产生的收益、每单位回撤的收益、成交笔数是否变化。
import { baseStrategy, variant, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const capitalOf = p => (p === '64' ? 157568 : 78784);
const WINDOWS = {
  y2025: { from: '2025-01-02', to: '2025-12-31' },
  y2026: { from: '2026-01-05', to: '2026-12-09' },
  both: { from: '2025-01-02', to: '2026-12-09' },
};

function full(strategy, window) {
  const rows = [];
  for (const symbol of SYMBOLS) for (const profileId of PROFILES) {
    const r = evaluate(strategy, symbol, profileId, window);
    rows.push({ symbol, profileId, net: r.net, maxDDPct: r.maxDDPct, trades: r.trades, maxDeployedPct: r.maxDeployedPct, fees: r.fees, closedCycles: r.closedCycles, profitableCycles: r.profitableCycles });
  }
  const capital = rows.reduce((s, r) => s + capitalOf(r.profileId), 0);
  const net = rows.reduce((s, r) => s + r.net, 0);
  const deployed = rows.reduce((s, r) => s + r.maxDeployedPct * capitalOf(r.profileId) / 100, 0);
  return {
    rows, net, returnPct: net / capital * 100, deployed,
    worstDDPct: Math.max(...rows.map(r => r.maxDDPct)),
    meanDDPct: rows.reduce((s, r) => s + r.maxDDPct, 0) / rows.length,
    trades: rows.reduce((s, r) => s + r.trades, 0),
    minNet: Math.min(...rows.map(r => r.net)),
    cycles: rows.reduce((s, r) => s + r.closedCycles, 0),
    profitable: rows.reduce((s, r) => s + r.profitableCycles, 0),
  };
}

const SLOT = { rules: { betaSlots: [0, 1] }, execution: { delay: 2 } };
const base = {};
for (const [k, w] of Object.entries(WINDOWS)) base[k] = full(baseStrategy, w);

console.log('=== 波动率定仓上限：边界外探查（窗口 [2,3]）===');
console.log('cap    合并净额   收益率    最差回撤  平均回撤  最大占用   收益/占用   收益/回撤  成交  周期(盈)   2025    2026');
const caps = [1.0, 1.25, 1.5, 1.8, 2.2, 2.6, 3.0, 4.0];
const capRows = [];
for (const cap of caps) {
  const strategy = variant({ rules: { ...SLOT.rules, betaVolScaleCap: cap }, execution: SLOT.execution });
  const r = full(strategy, WINDOWS.both);
  const r25 = full(strategy, WINDOWS.y2025);
  const r26 = full(strategy, WINDOWS.y2026);
  const perDeployed = r.net / r.deployed * 100;
  const perDD = r.net / r.worstDDPct;
  capRows.push({ cap, r, r25, r26, perDeployed, perDD });
  console.log(`${cap.toFixed(2).padEnd(6)} ${r.net.toFixed(0).padStart(8)}  ${(r.returnPct >= 0 ? '+' : '') + r.returnPct.toFixed(2)}%`.padEnd(20) +
    `  ${r.worstDDPct.toFixed(2).padStart(5)}%   ${r.meanDDPct.toFixed(2).padStart(5)}%  ${r.deployed.toFixed(0).padStart(8)}  ` +
    `${perDeployed.toFixed(2).padStart(7)}%  ${perDD.toFixed(0).padStart(8)}  ${String(r.trades).padStart(4)}  ` +
    `${r.cycles}(${r.profitable})`.padEnd(10) +
    `  ${(r25.net - base.y2025.net >= 0 ? '+' : '') + (r25.net - base.y2025.net).toFixed(0).padStart(6)}  ` +
    `${(r26.net - base.y2026.net >= 0 ? '+' : '') + (r26.net - base.y2026.net).toFixed(0).padStart(6)}`);
}
console.log();
console.log('基线参照：合并净额 ' + base.both.net.toFixed(0) + '  最差回撤 ' + base.both.worstDDPct.toFixed(2) +
  '%  最大占用 ' + base.both.deployed.toFixed(0) + '  收益/占用 ' + (base.both.net / base.both.deployed * 100).toFixed(2) +
  '%  收益/回撤 ' + (base.both.net / base.both.worstDDPct).toFixed(0));
console.log();

console.log('=== 杠杆效应判别 ===');
const ref = capRows.find(r => r.cap === 1.25);
for (const row of capRows) {
  const netRatio = row.r.net / ref.r.net;
  const depRatio = row.r.deployed / ref.r.deployed;
  const tradeRatio = row.r.trades / ref.r.trades;
  // 占用放大倍数 > 收益放大倍数 → 资金效率下降（纯杠杆）
  // 成交笔数不变 + 占用放大 → 纯仓位放大
  // 成交笔数变化 → 行为真的变了
  const verdict = row.cap === ref.cap ? '参照' :
    Math.abs(tradeRatio - 1) < 0.05 && Math.abs(netRatio - depRatio) < 0.15 ? '纯杠杆' :
    row.perDeployed >= ref.perDeployed * 0.97 ? '效率保持' : '效率下降';
  console.log(`  cap ${row.cap.toFixed(2)}  收益×${netRatio.toFixed(2)}  占用×${depRatio.toFixed(2)}  成交×${tradeRatio.toFixed(2)}  ` +
    `收益/占用 ${row.perDeployed.toFixed(2)}% (参照 ${ref.perDeployed.toFixed(2)}%)  → ${verdict}`);
}
console.log();

console.log('=== 与 maxExposure 的关系（占用上限是否已绑定）===');
for (const exposure of [0.44, 0.5, 0.56]) {
  for (const cap of [1.25, 1.8, 2.6]) {
    const strategy = variant({ rules: { ...SLOT.rules, betaVolScaleCap: cap }, risk: { betaMaxExposure: exposure }, execution: SLOT.execution });
    const r = full(strategy, WINDOWS.both);
    console.log(`  maxExposure ${exposure.toFixed(2)}  cap ${cap.toFixed(2)}  净额 ${r.net.toFixed(0).padStart(7)}  ` +
      `回撤 ${r.worstDDPct.toFixed(2)}%  占用 ${r.deployed.toFixed(0).padStart(7)}  成交 ${r.trades}`);
  }
}
console.log();

console.log('=== 候选方案：窗口 [2,3] + cap 1.8 的逐组合与预热检验 ===');
const cand = variant({ rules: { ...SLOT.rules, betaVolScaleCap: 1.8 }, execution: SLOT.execution });
for (const symbol of SYMBOLS) {
  for (const profileId of PROFILES) {
    const b = evaluate(baseStrategy, symbol, profileId, WINDOWS.both);
    const c = evaluate(cand, symbol, profileId, WINDOWS.both);
    console.log(`  ${symbol} p${profileId}: ${b.net.toFixed(0).padStart(6)} -> ${c.net.toFixed(0).padStart(6)} ` +
      `(${(c.net - b.net >= 0 ? '+' : '') + (c.net - b.net).toFixed(0).padStart(6)}) | ` +
      `回撤 ${b.maxDDPct.toFixed(2)}% -> ${c.maxDDPct.toFixed(2)}% | 占用 ${b.maxDeployedPct.toFixed(1)}% -> ${c.maxDeployedPct.toFixed(1)}% | ` +
      `成交 ${b.trades} -> ${c.trades}`);
  }
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/volcap.json',
  JSON.stringify(capRows.map(r => ({
    cap: r.cap, net: r.r.net, returnPct: r.r.returnPct, worstDDPct: r.r.worstDDPct,
    deployed: r.r.deployed, perDeployed: r.perDeployed, perDD: r.perDD,
    trades: r.r.trades, cycles: r.r.cycles, profitable: r.r.profitable,
    d25: r.r25.net - base.y2025.net, d26: r.r26.net - base.y2026.net,
  })), null, 1));
console.log();
console.log('saved volcap.json');
