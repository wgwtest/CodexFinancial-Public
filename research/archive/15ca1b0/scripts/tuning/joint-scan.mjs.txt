// 联合搜索：每个参数的取值空间都包含基线值，因此「只改一个参数」也在搜索范围内，
// 避免被迫同时改动所有参数导致改进相互抵消。
import { baseStrategy, variant, assess, score, objective } from './harness.mjs';
import fs from 'node:fs';

// 基线值：betaTakeATR=1, betaTargetFadeDays=40, betaVolTarget=0.04,
//        betaAddATR=1.4, betaTakePct=0.017, betaShockATR=1.6
const SPACE = {
  'risk.betaTakeATR': [0.6, 0.75, 0.9, 1],
  'risk.betaTargetFadeDays': [20, 24, 32, 40],
  'rules.betaVolTarget': [0.04, 0.05, 0.055],
  'rules.betaAddATR': [1.0, 1.2, 1.4],
  'risk.betaTakePct': [0.017, 0.022, 0.028],
  'rules.betaShockATR': [1.6, 1.9, 2.2],
};

const keys = Object.keys(SPACE);
const idx = keys.map(() => 0);
const bsc = score(assess(baseStrategy, ['full', 'early', 'late']));
const bobj = objective(bsc);
const pct = v => v.toFixed(2) + '%';

console.log(`基线 obj=${bobj.toFixed(4)} | 全${pct(bsc.full.returnPct)} 回撤${pct(bsc.full.worstDDPct)} 成交${bsc.full.trades} | 内${pct(bsc.early.returnPct)} 外${pct(bsc.late.returnPct)}`);
const total = Object.values(SPACE).reduce((n, v) => n * v.length, 1);
console.log(`组合数: ${total}`);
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
    const sc = score(assess(variant(ov), ['full', 'early', 'late']));
    const changed = Object.entries(assignment)
      .filter(([p, v]) => {
        const [g, k] = p.split('.');
        return baseStrategy[g]?.[k] !== v;
      })
      .map(([p, v]) => `${p.split('.')[1]}=${v}`);
    all.push({ assignment, changed, obj: objective(sc), sc });
  } catch (error) {
    // 非法组合跳过
  }
  done++;
  if (done % 150 === 0) process.stdout.write(`  ${done}/${total}\n`);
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
const strict = better.filter(r =>
  r.sc.early.returnPct >= bsc.early.returnPct &&
  r.sc.late.returnPct >= bsc.late.returnPct &&
  r.sc.full.profitable === 4 &&
  r.sc.full.minReturnPct > 0);

console.log(`有效组合: ${all.length} | 优于基线: ${better.length} | 严格通过(双区间不劣+全盈利): ${strict.length}`);
console.log();

strict.sort((a, b) => b.obj - a.obj);
console.log('=== 严格通过的前 15 名 ===');
for (const r of strict.slice(0, 15)) {
  const f = r.sc.full, e = r.sc.early, l = r.sc.late;
  console.log(`obj=${r.obj.toFixed(3)} | 全${pct(f.returnPct)} 回撤${pct(f.worstDDPct)} 成交${String(f.trades).padStart(3)} | 内${pct(e.returnPct)} 外${pct(l.returnPct)} | 最差${pct(f.minReturnPct)}`);
  console.log(`   改动 ${r.changed.length} 项: ${r.changed.join(' ') || '(无，即基线)'}`);
}

fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/joint-fixed.json',
  JSON.stringify({ base: { obj: bobj, scored: bsc }, strict: strict.slice(0, 60), betterCount: better.length, total: all.length }, null, 1));
console.log();
console.log('已保存 joint-fixed.json');
