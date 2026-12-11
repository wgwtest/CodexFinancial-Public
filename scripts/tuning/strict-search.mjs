// Strict search: require the candidate to be no worse than the baseline on EVERY
// symbol/profile cell (full range, in-sample and out-of-sample) with no drawdown
// degradation. This rejects "improvements" that merely move profit between symbols.
import { baseStrategy, variant, assess, score, objective, evaluate, SYMBOLS, PROFILES } from './harness.mjs';
import fs from 'node:fs';

const pct = v => v.toFixed(2) + '%';
const FULL = { from: '2026-01-05', to: '2026-12-09' };
const EARLY = { from: '2026-01-05', to: '2026-06-30' };
const LATE = { from: '2026-07-01', to: '2026-12-09' };

const SPACE = {
  'risk.betaTakeATR': [0.6, 0.75, 0.9, 1],
  'risk.betaTargetFadeDays': [16, 20, 24, 32, 40],
  'rules.betaVolTarget': [0.04, 0.05, 0.055],
  'rules.betaAddATR': [1.0, 1.2, 1.4],
  'risk.betaTakePct': [0.017, 0.022, 0.028],
  'rules.betaShockATR': [1.6, 1.9, 2.2],
};

const baseCells = {};
for (const symbol of SYMBOLS) {
  for (const profileId of PROFILES) {
    baseCells[symbol + profileId] = {
      full: evaluate(baseStrategy, symbol, profileId, FULL),
      early: evaluate(baseStrategy, symbol, profileId, EARLY),
      late: evaluate(baseStrategy, symbol, profileId, LATE),
    };
  }
}
const bsc = score(assess(baseStrategy, ['full', 'early', 'late']));
const bobj = objective(bsc);
console.log(`base obj=${bobj.toFixed(4)} | full ${pct(bsc.full.returnPct)} dd ${pct(bsc.full.worstDDPct)} | in ${pct(bsc.early.returnPct)} out ${pct(bsc.late.returnPct)}`);

const keys = Object.keys(SPACE);
const idx = keys.map(() => 0);
const total = Object.values(SPACE).reduce((n, v) => n * v.length, 1);
console.log('combinations: ' + total);
console.log();

const all = [];
let done = 0;
while (true) {
  const assignment = Object.fromEntries(keys.map((k, i) => [k, SPACE[k][idx[i]]]));
  const ov = { rules: {}, risk: {} };
  for (const [p, v] of Object.entries(assignment)) {
    const [g, k] = p.split('.');
    ov[g][k] = v;
  }
  try {
    const strategy = variant(ov);
    const sc = score(assess(strategy, ['full', 'early', 'late']));
    const obj = objective(sc);
    let allCellsOk = true;
    let worstDelta = Infinity;
    let ddWorse = false;
    for (const symbol of SYMBOLS) {
      for (const profileId of PROFILES) {
        const key = symbol + profileId;
        const cFull = evaluate(strategy, symbol, profileId, FULL);
        const cEarly = evaluate(strategy, symbol, profileId, EARLY);
        const cLate = evaluate(strategy, symbol, profileId, LATE);
        const delta = cFull.net - baseCells[key].full.net;
        worstDelta = Math.min(worstDelta, delta);
        if (delta < -1e-6) allCellsOk = false;
        if (cEarly.net < baseCells[key].early.net - 1e-6) allCellsOk = false;
        if (cLate.net < baseCells[key].late.net - 1e-6) allCellsOk = false;
        if (cFull.maxDDPct > baseCells[key].full.maxDDPct + 1e-6) ddWorse = true;
      }
    }
    const changed = Object.entries(assignment)
      .filter(([p, v]) => { const [g, k] = p.split('.'); return baseStrategy[g]?.[k] !== v; })
      .map(([p, v]) => p.split('.')[1] + '=' + v);
    all.push({ assignment, changed, obj, sc, allCellsOk, ddWorse, worstDelta });
  } catch (error) {
    // invalid combination: skip
  }
  done++;
  if (done % 400 === 0) process.stdout.write('  ' + done + '/' + total + '\n');
  let i = keys.length - 1;
  while (i >= 0) {
    idx[i]++;
    if (idx[i] < SPACE[keys[i]].length) break;
    idx[i] = 0;
    i--;
  }
  if (i < 0) break;
}

const better = all.filter(r => r.obj > bobj + 1e-9);
const noDdWorse = better.filter(r => !r.ddWorse);
const strict = better.filter(r => r.allCellsOk && !r.ddWorse);

console.log('valid: ' + all.length + ' | objective better: ' + better.length +
  ' | dd not worse: ' + noDdWorse.length + ' | strict pass: ' + strict.length);
console.log();

if (strict.length) {
  strict.sort((a, b) => b.obj - a.obj);
  console.log('=== strict pass, top 10 ===');
  for (const r of strict.slice(0, 10)) {
    const f = r.sc.full, e = r.sc.early, l = r.sc.late;
    console.log(`obj=${r.obj.toFixed(3)} | full ${pct(f.returnPct)} dd ${pct(f.worstDDPct)} trades ${f.trades} | in ${pct(e.returnPct)} out ${pct(l.returnPct)} | worst cell delta ${r.worstDelta.toFixed(0)}`);
    console.log('   changes(' + r.changed.length + '): ' + (r.changed.join(' ') || '(baseline)'));
  }
} else {
  console.log('NO candidate satisfies: every cell no worse + in/out no worse + dd not worse.');
  console.log();
  console.log('=== top 10 by objective (failed strict, for reference) ===');
  better.sort((a, b) => b.obj - a.obj);
  for (const r of better.slice(0, 10)) {
    const f = r.sc.full;
    const cellFlag = r.allCellsOk ? 'cells-ok' : 'cells-worse';
    const ddFlag = r.ddWorse ? 'dd-worse' : 'dd-ok';
    console.log(`obj=${r.obj.toFixed(3)} | full ${pct(f.returnPct)} dd ${pct(f.worstDDPct)} | worst cell delta ${r.worstDelta.toFixed(0)} | ${cellFlag} ${ddFlag}`);
    console.log('   changes: ' + (r.changed.join(' ') || '(baseline)'));
  }
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/strict.json',
  JSON.stringify({
    base: { obj: bobj, scored: bsc },
    strict: strict.slice(0, 30).map(r => ({ changed: r.changed, obj: r.obj, scored: r.sc, worstDelta: r.worstDelta })),
    counts: { total: all.length, better: better.length, noDdWorse: noDdWorse.length, strict: strict.length },
  }, null, 1));
console.log();
console.log('saved strict.json');
