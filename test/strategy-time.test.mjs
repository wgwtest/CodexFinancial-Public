import assert from 'node:assert/strict';
import test from 'node:test';
import { beijingTime, newestSchemes } from '../public/state/format.mjs';
import { backtestForm } from '../public/views/overview.mjs';
import { shell } from '../public/views/shell.mjs';
import { schemesPage } from '../public/views/schemes.mjs';

test('策略时间统一为北京时间，缺少来源的放末尾，排序不改动原始清单', () => {
  assert.equal(beijingTime('2026-12-12T16:10:00Z'),'2026-12-13 00:10:00');
  assert.equal(beijingTime('2026-12-09'),'时间未登记');
  const items=['a','b','c','d'].map((file,i)=>({file,id:file,version:'1',valid:true,
    profile:{registeredAt:[null,'2026-12-13T11:57:08+08:00','2026-12-13T04:34:43Z','2026-12-13T04:34:43Z'][i]}}));
  assert.deepEqual(newestSchemes(items).map(x=>x.file),['c','d','b','a']);
  assert.equal(items[0].file,'a');
  const state={page:'overview',schemes:{active:'b',strategies:items},boot:{
    strategyRuns:[{id:'run',strategy:'b',version:'1',from:'2026-01-05',to:'2026-12-09',
      createdAt:'2026-12-13T06:00:00Z',demo:true,metrics:{capital:100000}}],
    instruments:[],firstDate:'2026-01-05',snapshotDate:'2026-12-09'}};
  const form=backtestForm(state);
  assert.ok(form.indexOf('c v1')<form.indexOf('b v1'));
  assert.match(form,/value="b" selected>b v1.*2026-12-13 11:57:08/);
  assert.doesNotMatch(shell(state,'',form),/compact-price|snapshot-tag|compact-change/);
  const cards=schemesPage(state);
  assert.match(cards,/首次登记 · 2026-12-13 11:57:08/);
  assert.match(cards,/运行于 2026-12-13 14:00:00/);
});
