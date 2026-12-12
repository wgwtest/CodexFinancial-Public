// 稳健性检验：对候选解做参数邻域扰动、逐标的、逐情景与更细区间切分的检验，
// 确认改进不是由个别参数值或个别区间偶然造成。
import { baseStrategy, variant, assess, score, objective, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const pct = v => v.toFixed(2) + '%';
const bsc = score(assess(baseStrategy, ['full', 'early', 'late']));
const bobj = objective(bsc);

// 候选解：联合搜索严格通过的第一名（改动最少的那组）。
const CANDIDATE = {
  risk: { betaTargetFadeDays: 20, betaTakePct: 0.028 },
  rules: { betaShockATR: 2.2 },
};

console.log('=== 候选解 ===');
console.log('risk.betaTargetFadeDays: 40 → 20');
console.log('risk.betaTakePct: 0.017 → 0.028');
console.log('rules.betaShockATR: 1.6 → 2.2');
console.log();

const cand = variant(CANDIDATE);
const csc = score(assess(cand, ['full', 'early', 'late']));
const cobj = objective(csc);

const line = (name, sc, obj) =>
  `${name.padEnd(22)} obj=${obj.toFixed(3).padStart(7)} | 全${pct(sc.full.returnPct)} 回撤${pct(sc.full.worstDDPct)} 成交${String(sc.full.trades).padStart(3)} | 内${pct(sc.early.returnPct)} 外${pct(sc.late.returnPct)} | 盈利${sc.full.profitable}/4`;

console.log(line('基线', bsc, bobj));
console.log(line('候选', csc, cobj));
console.log();

// 1. 逐标的逐情景明细
console.log('=== 逐标的逐情景 ===');
const bRows = assess(baseStrategy, ['full']);
const cRows = assess(cand, ['full']);
for (let i = 0; i < bRows.length; i++) {
  const b = bRows[i], c = cRows[i];
  console.log(`  ${b.symbol} 情景${b.profileId}: 基线 ${pct(b.returnPct)} 回撤${pct(b.maxDDPct)} 成交${b.trades} → 候选 ${pct(c.returnPct)} 回撤${pct(c.maxDDPct)} 成交${c.trades}`);
}
console.log();

// 2. 参数邻域扰动：每个参数上下微调，改进应当保持，而不是只有一个孤点。
console.log('=== 参数邻域扰动（改进是否稳健）===');
const NEIGHBORS = [
  { name: 'betaTargetFadeDays 16', patch: { risk: { betaTargetFadeDays: 16, betaTakePct: 0.028 }, rules: { betaShockATR: 2.2 } } },
  { name: 'betaTargetFadeDays 18', patch: { risk: { betaTargetFadeDays: 18, betaTakePct: 0.028 }, rules: { betaShockATR: 2.2 } } },
  { name: 'betaTargetFadeDays 24', patch: { risk: { betaTargetFadeDays: 24, betaTakePct: 0.028 }, rules: { betaShockATR: 2.2 } } },
  { name: 'betaTakePct 0.022', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.022 }, rules: { betaShockATR: 2.2 } } },
  { name: 'betaTakePct 0.034', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.034 }, rules: { betaShockATR: 2.2 } } },
  { name: 'betaShockATR 1.9', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.028 }, rules: { betaShockATR: 1.9 } } },
  { name: 'betaShockATR 2.5', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.028 }, rules: { betaShockATR: 2.5 } } },
  { name: 'betaShockATR 1.6(基线)', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.028 }, rules: { betaShockATR: 1.6 } } },
];
for (const n of NEIGHBORS) {
  try {
    const sc = score(assess(variant(n.patch), ['full', 'early', 'late']));
    const o = objective(sc);
    const beat = o > bobj ? '优于基线' : '劣于基线';
    console.log(`  ${n.name.padEnd(28)} obj=${o.toFixed(3)} ${beat} | 全${pct(sc.full.returnPct)} 回撤${pct(sc.full.worstDDPct)} | 内${pct(sc.early.returnPct)} 外${pct(sc.late.returnPct)}`);
  } catch (error) {
    console.log(`  ${n.name.padEnd(28)} 报错 ${error.message.slice(0, 40)}`);
  }
}
console.log();

// 3. 逐参数单独贡献：确认每个改动都必要。
console.log('=== 逐参数单独贡献 ===');
const SINGLES = [
  { name: '仅 betaTargetFadeDays=20', patch: { risk: { betaTargetFadeDays: 20 } } },
  { name: '仅 betaTakePct=0.028', patch: { risk: { betaTakePct: 0.028 } } },
  { name: '仅 betaShockATR=2.2', patch: { rules: { betaShockATR: 2.2 } } },
  { name: '前两项组合', patch: { risk: { betaTargetFadeDays: 20, betaTakePct: 0.028 } } },
  { name: '后两项组合', patch: { risk: { betaTakePct: 0.028 }, rules: { betaShockATR: 2.2 } } },
];
for (const s of SINGLES) {
  const sc = score(assess(variant(s.patch), ['full', 'early', 'late']));
  const o = objective(sc);
  console.log(`  ${s.name.padEnd(28)} obj=${o.toFixed(3)} ${o > bobj ? '优于基线' : '劣于基线'} | 全${pct(sc.full.returnPct)} 回撤${pct(sc.full.worstDDPct)} | 内${pct(sc.early.returnPct)} 外${pct(sc.late.returnPct)}`);
}
console.log();

// 4. 更细的区间切分：按季度看是否每段都不恶化。
console.log('=== 季度切分（候选是否每段都不劣于基线）===');
const QUARTERS = [
  ['Q1', '2026-01-05', '2026-03-31'],
  ['Q2', '2026-04-01', '2026-06-30'],
  ['Q3', '2026-07-01', '2026-09-30'],
  ['Q4', '2026-10-01', '2026-12-09'],
];
let quarterOk = true;
for (const [name, from, to] of QUARTERS) {
  const { evaluate } = await import('./harness.mjs');
  const window = { from, to };
  let bNet = 0, cNet = 0, capital = 0, bWorst = 0, cWorst = 0;
  for (const symbol of SYMBOLS) {
    for (const profileId of PROFILES) {
      const b = evaluate(baseStrategy, symbol, profileId, window);
      const c = evaluate(cand, symbol, profileId, window);
      bNet += b.net; cNet += c.net;
      capital += profileId === '64' ? 157568 : 78784;
      bWorst = Math.max(bWorst, b.maxDDPct); cWorst = Math.max(cWorst, c.maxDDPct);
    }
  }
  const bRet = bNet / capital * 100, cRet = cNet / capital * 100;
  const ok = cRet >= bRet - 1e-9;
  if (!ok) quarterOk = false;
  console.log(`  ${name} (${from}~${to}): 基线 ${pct(bRet)} 回撤${pct(bWorst)} → 候选 ${pct(cRet)} 回撤${pct(cWorst)} ${ok ? '✓不劣' : '✗劣化'}`);
}
console.log();

console.log('季度全部不劣:', quarterOk ? '是' : '否');

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/robustness.json',
  JSON.stringify({ candidate: CANDIDATE, base: { obj: bobj, scored: bsc }, candidateScore: { obj: cobj, scored: csc }, quarterOk }, null, 1));
console.log('已保存 robustness.json');
