// 单参数敏感度扫描：在保持策略骨架不动的前提下，逐个参数在其合理范围内变动，
// 观察目标函数与关键指标的变化，用于筛选值得进入联合搜索的参数。
import { baseStrategy, variant, assess, score, objective, WINDOWS } from './harness.mjs';
import fs from 'node:fs';

// 骨架参数不动：入场模式、退出方式、补仓模式、挂单窗口、档位数量由设计文档固定。
// 下表只列文档中作为「数值阈值」出现的参数。
const GRID = {
  // rules：入场与补仓
  'rules.betaDepthATR': [0.55, 0.75, 0.95, 1.15, 1.35],
  'rules.betaEntryBufferATR': [0.05, 0.08, 0.11, 0.15, 0.2],
  'rules.betaAddATR': [1.0, 1.2, 1.4, 1.6, 1.8],
  'rules.betaAddPct': [0.02, 0.03, 0.04, 0.05, 0.06],
  'rules.betaAddSpacing': [1, 2, 3, 4],
  'rules.betaAddDeadline': [8, 12, 16, 24, 32],
  'rules.betaShockATR': [1.2, 1.4, 1.6, 1.9, 2.2],
  'rules.betaVolTarget': [0.025, 0.03, 0.04, 0.05, 0.06],
  'rules.betaLookback': [10, 12, 15, 18, 22],
  'rules.betaSlowLen': [25, 30, 35, 42],
  // risk：仓位与退出
  'risk.betaMaxExposure': [0.30, 0.38, 0.44, 0.50, 0.56],
  'risk.betaCycleBudget': [0.05, 0.065, 0.078, 0.095],
  'risk.betaStressDrop': [0.12, 0.15, 0.18, 0.22],
  'risk.betaStopPct': [0.07, 0.09, 0.11, 0.13, 0.15],
  'risk.betaDamageMinAge': [2, 3, 4, 6],
  'risk.betaMaxHold': [30, 42, 56, 70],
  'risk.betaTakeATR': [0.6, 0.8, 1.0, 1.2, 1.5],
  'risk.betaTakePct': [0.010, 0.014, 0.017, 0.022, 0.028],
  'risk.betaTrailATR': [1.2, 1.4, 1.65, 1.9, 2.2],
  'risk.betaTailDays': [14, 20, 24, 32, 40],
  'risk.betaTargetFadeDays': [24, 32, 40, 56],
  'risk.betaCooldown': [3, 4, 6, 8, 10],
  'risk.betaLockedFrac': [0.3, 0.4, 0.5, 0.6],
};

function applyOverride(path, value) {
  const [group, key] = path.split('.');
  return { [group]: { [key]: value } };
}

const baseRows = assess(baseStrategy, ['full', 'early', 'late']);
const baseScore = score(baseRows);
const baseObj = objective(baseScore);
console.log('基线目标值:', baseObj.toFixed(4));
console.log('基线全区间:', baseScore.full.returnPct.toFixed(2) + '%', '回撤', baseScore.full.worstDDPct.toFixed(2) + '%', '成交', baseScore.full.trades);
console.log('基线样本内:', baseScore.early.returnPct.toFixed(2) + '%', '| 样本外:', baseScore.late.returnPct.toFixed(2) + '%');
console.log();

const results = [];
for (const [path, values] of Object.entries(GRID)) {
  const row = { path, base: baseObj, tests: [] };
  for (const value of values) {
    try {
      const strategy = variant(applyOverride(path, value));
      const scored = score(assess(strategy, ['full', 'early', 'late']));
      row.tests.push({
        value,
        obj: objective(scored),
        full: scored.full.returnPct,
        worstDD: scored.full.worstDDPct,
        trades: scored.full.trades,
        early: scored.early.returnPct,
        late: scored.late.returnPct,
        minRet: scored.full.minReturnPct,
        profitable: scored.full.profitable,
      });
    } catch (error) {
      row.tests.push({ value, error: error.message.slice(0, 60) });
    }
  }
  const valid = row.tests.filter(t => t.obj !== undefined);
  if (valid.length) {
    const best = valid.reduce((a, b) => (b.obj > a.obj ? b : a));
    const objs = valid.map(t => t.obj);
    row.best = best;
    row.spread = Math.max(...objs) - Math.min(...objs);
  }
  results.push(row);
  const spread = row.spread?.toFixed(3) ?? 'n/a';
  const bestTxt = row.best ? `${row.best.value} → ${row.best.obj.toFixed(3)}` : '无有效值';
  console.log(`${path.padEnd(30)} 目标值跨度 ${spread.padStart(7)}  最优 ${bestTxt}`);
}

fs.mkdirSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning', { recursive: true });
fs.writeFileSync('/root/.codebuddy/artifact/2f8a7d30-9c21-4f0b-1d92-7e40c19f9000/tuning/sensitivity.json',
  JSON.stringify({ base: { obj: baseObj, score: baseScore }, results }, null, 1));
console.log();
console.log('已保存 sensitivity.json');
