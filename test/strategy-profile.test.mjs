import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildEngineConfig } from '../strategy/backtest.mjs';
import { strategyProfile } from '../strategy/profile.mjs';
import { profileMarkup } from '../public/views/strategy-profile.mjs';

const read = file => JSON.parse(readFileSync(new URL('../strategy/config/'+file+'.json',import.meta.url)));
test('Rebound-075 只改变首仓回落系数，原策略独立保留', () => {
  const a = buildEngineConfig(read('rebound-high'));
  const b = buildEngineConfig(read('rebound-075'));
  assert.equal(a.rules.betaDepthATR,.95);
  assert.equal(b.rules.betaDepthATR,.75);
  a.rules.betaDepthATR=.75;
  assert.deepEqual(a,b);
});
test('策略说明覆盖所有合并参数，默认值和未启用字段可辨识', () => {
  for (const file of ['rebound-075','rebound-high','b7-high','b7-high-tuned-a','b7-high-tuned-b','b7-high-window']) {
    const c=read(file),p=strategyProfile(c);
    assert.ok(p,file);
    assert.ok(Number.isFinite(Date.parse(p.registeredAt)) && p.timeSource, file);
    assert.deepEqual(p.fields.map(f=>f.key).sort(),Object.values(buildEngineConfig(c)).flatMap(g=>Object.keys(g)).sort());
    assert.equal(p.fields.find(f=>f.key==='betaAddDeadline').tuning==='未启用',file.startsWith('rebound'));
    const html=profileMarkup({...c,file,profile:p});
    assert.ok(html.includes(String(c.rules.betaDepthATR)));
    assert.match(html,/算法依据/);
    assert.match(html,/验证口径/);
    assert.match(html,/未通过独立前瞻验证/);
  }
});
test('同名策略参数变动后不再沿用旧评估', () => {
  const c=read('rebound-075');
  c.rules.betaDepthATR=.85;
  assert.equal(strategyProfile(c),null);
  assert.match(profileMarkup({...c,profile:null}),/重新核对/);
});
