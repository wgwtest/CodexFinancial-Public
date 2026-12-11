// Verify the strict-pass candidate: per-cell detail, neighbourhood robustness,
// quarterly split, and minimal-change analysis.
import { baseStrategy, variant, assess, score, objective, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const pct = v => v.toFixed(2) + '%';
const FULL = { from: '2026-01-05', to: '2026-12-09' };
const QUARTERS = [
  ['Q1', '2026-01-05', '2026-03-31'],
  ['Q2', '2026-04-01', '2026-06-30'],
  ['Q3', '2026-07-01', '2026-09-30'],
  ['Q4', '2026-10-01', '2026-12-09'],
];

const CANDIDATE = {
  rules: { betaVolTarget: 0.055, betaAddATR: 1.0 },
  risk: { betaTakePct: 0.028 },
};

console.log('=== candidate (4 changes, strict pass, fewest changes among top) ===');
console.log('rules.betaVolTarget : 0.04  -> 0.055');
console.log('rules.betaAddATR    : 1.4   -> 1.0');
console.log('risk.betaTakePct    : 0.017 -> 0.028');
console.log();

const cand = variant(CANDIDATE);
const bsc = score(assess(baseStrategy, ['full', 'early', 'late']));
const csc = score(assess(cand, ['full', 'early', 'late']));
const bobj = objective(bsc), cobj = objective(csc);

const summary = (name, sc, obj) =>
  `${name.padEnd(10)} obj=${obj.toFixed(3).padStart(7)} | full ${pct(sc.full.returnPct)} dd ${pct(sc.full.worstDDPct)} trades ${sc.full.trades} | in ${pct(sc.early.returnPct)} out ${pct(sc.late.returnPct)}`;
console.log(summary('baseline', bsc, bobj));
console.log(summary('candidate', csc, cobj));
console.log();

console.log('=== per cell (full range) ===');
for (const symbol of SYMBOLS) {
  for (const profileId of PROFILES) {
    const b = evaluate(baseStrategy, symbol, profileId, FULL);
    const c = evaluate(cand, symbol, profileId, FULL);
    const d = c.net - b.net;
    const flag = d >= -1e-6 ? 'ok' : 'WORSE';
    console.log(`  ${symbol} p${profileId}: net ${b.net.toFixed(0)} -> ${c.net.toFixed(0)} (${d >= 0 ? '+' : ''}${d.toFixed(0)}) ${flag} | dd ${pct(b.maxDDPct)} -> ${pct(c.maxDDPct)} | trades ${b.trades} -> ${c.trades}`);
  }
}
console.log();

console.log('=== quarterly split ===');
let quarterOk = true;
for (const [name, from, to] of QUARTERS) {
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
  console.log(`  ${name} (${from}~${to}): base ${pct(bRet)} dd ${pct(bWorst)} -> cand ${pct(cRet)} dd ${pct(cWorst)} ${ok ? 'ok' : 'WORSE'}`);
}
console.log();

console.log('=== neighbourhood robustness ===');
const NEIGHBORS = [
  ['betaVolTarget 0.045', { rules: { betaVolTarget: 0.045, betaAddATR: 1.0 }, risk: { betaTakePct: 0.028 } }],
  ['betaVolTarget 0.05', { rules: { betaVolTarget: 0.05, betaAddATR: 1.0 }, risk: { betaTakePct: 0.028 } }],
  ['betaVolTarget 0.06', { rules: { betaVolTarget: 0.06, betaAddATR: 1.0 }, risk: { betaTakePct: 0.028 } }],
  ['betaAddATR 0.9', { rules: { betaVolTarget: 0.055, betaAddATR: 0.9 }, risk: { betaTakePct: 0.028 } }],
  ['betaAddATR 1.2', { rules: { betaVolTarget: 0.055, betaAddATR: 1.2 }, risk: { betaTakePct: 0.028 } }],
  ['betaTakePct 0.022', { rules: { betaVolTarget: 0.055, betaAddATR: 1.0 }, risk: { betaTakePct: 0.022 } }],
  ['betaTakePct 0.034', { rules: { betaVolTarget: 0.055, betaAddATR: 1.0 }, risk: { betaTakePct: 0.034 } }],
];
let neighborOk = 0;
for (const [name, patch] of NEIGHBORS) {
  try {
    const sc = score(assess(variant(patch), ['full', 'early', 'late']));
    const o = objective(sc);
    const beat = o > bobj;
    if (beat) neighborOk++;
    console.log(`  ${name.padEnd(22)} obj=${o.toFixed(3)} ${beat ? 'better' : 'worse '} | full ${pct(sc.full.returnPct)} dd ${pct(sc.full.worstDDPct)} | in ${pct(sc.early.returnPct)} out ${pct(sc.late.returnPct)}`);
  } catch (error) {
    console.log(`  ${name.padEnd(22)} error ${error.message.slice(0, 40)}`);
  }
}
console.log(`  neighbours beating baseline: ${neighborOk}/${NEIGHBORS.length}`);
console.log();

console.log('=== individual contribution ===');
const SINGLES = [
  ['betaVolTarget only', { rules: { betaVolTarget: 0.055 } }],
  ['betaAddATR only', { rules: { betaAddATR: 1.0 } }],
  ['betaTakePct only', { risk: { betaTakePct: 0.028 } }],
  ['VolTarget+AddATR', { rules: { betaVolTarget: 0.055, betaAddATR: 1.0 } }],
  ['VolTarget+TakePct', { rules: { betaVolTarget: 0.055 }, risk: { betaTakePct: 0.028 } }],
  ['AddATR+TakePct', { rules: { betaAddATR: 1.0 }, risk: { betaTakePct: 0.028 } }],
];
for (const [name, patch] of SINGLES) {
  const sc = score(assess(variant(patch), ['full', 'early', 'late']));
  const o = objective(sc);
  console.log(`  ${name.padEnd(22)} obj=${o.toFixed(3)} ${o > bobj ? 'better' : 'worse '} | full ${pct(sc.full.returnPct)} dd ${pct(sc.full.worstDDPct)} | in ${pct(sc.early.returnPct)} out ${pct(sc.late.returnPct)}`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/verify.json',
  JSON.stringify({ candidate: CANDIDATE, baseline: { obj: bobj, scored: bsc }, candidateScore: { obj: cobj, scored: csc }, quarterOk, neighborOk, neighborTotal: NEIGHBORS.length }, null, 1));
console.log();
console.log('saved verify.json');
