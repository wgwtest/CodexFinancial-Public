import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { digest, backtestStore } from '../lib/backtest-results.mjs';
import { demoDays } from '../lib/demo.mjs';
import { marketCatalog, instruments } from '../lib/market.mjs';
import { prepareBacktestDays } from '../lib/backtest-data.mjs';
import { defaultStrategy, replay, runReport } from '../strategy/replay.mjs';
import { runCandidate } from '../strategy/engine.mjs';
import { ladderRules } from '../strategy/ladder-rules.mjs';

test('参数拒绝拼错字段、非法选项和错误的撮合设置', () => {
  const invalid = structuredClone(defaultStrategy);
  invalid.parameters.betaMaxHlod = 1;
  assert.throws(() => replay(demoDays, { strategy: invalid }), /未知参数 betaMaxHlod/);
  delete invalid.parameters.betaMaxHlod;
  invalid.profiles['32'].parameters.betaWeights[0] = -.1;
  assert.throws(() => replay(demoDays, { strategy: invalid }), /profiles\.32\.parameters\.betaWeights/);
  invalid.profiles['32'].parameters.betaWeights[0] = .12;
  invalid.execution.delay = 9;
  assert.throws(() => replay(demoDays, { strategy: invalid }), /execution\.delay/);
});

test('替换交易规则可沿用撮合记账，原 B7-High 演示输出保持一致', () => {
  const baseline = replay(demoDays);
  assert.equal(digest(baseline.summary), '4b75f9329aecacc220fcfe903fb80b5cdcb87cf3c6f8da321115af496796dd6d');
  assert.equal(digest(baseline.trades), 'd198f6c52c60da76fe76ce9d90ac475d7ea2ee0a5529c638628307858b6c606b');
  const noEntry = runCandidate(demoDays, { capital: baseline.summary.capital }, baseline.config, {
    rules: { ...ladderRules, planBuy: () => null },
  });
  assert.equal(noEntry.trades.length, 0);
  assert.equal(noEntry.summary.cash, baseline.summary.capital);
});

function fixture(instrument) {
  return {
    symbol: instrument.symbol, source: 'BaoStock', adjustment: 'unadjusted', actions: [],
    daily: demoDays.map((day, i) => [day.date, instrument.ticker, day.open,
      Math.max(...day.b.map(bar => bar.h)), Math.min(...day.b.map(bar => bar.l)), day.close,
      demoDays[i - 1]?.close ?? day.open, day.b.reduce((sum, bar) => sum + bar.v, 0), '1']),
    intraday: demoDays.flatMap(day => day.b.map(bar => [day.date,
      bar.stamp.replace(/[ :-]/g, '') + '000', instrument.ticker, bar.o, bar.h, bar.l, bar.c, bar.v])),
    benchmark: demoDays.map((day, i) => [day.date, 3600 + i * 2]),
  };
}

test('行情缓存直接回测、保存、同口径对比和独立快照读取', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'financial-replay-pipeline-'));
  const marketDir = path.join(directory, 'market');
  const backtestDir = path.join(directory, 'backtests');
  const dataDir = path.join(directory, 'personal');
  await mkdir(marketDir);
  t.after(() => rm(directory, { recursive: true, force: true }));

  for (const instrument of instruments) {
    await writeFile(path.join(marketDir, instrument.symbol + '.json'), JSON.stringify(fixture(instrument)));
  }
  const symbol = instruments[0].symbol;
  const market = marketCatalog(marketDir).get(symbol);
  const days = prepareBacktestDays(market);
  assert.equal(days[13].atrBefore, null);
  assert.ok(days[14].atrBefore > 0);
  assert.throws(() => prepareBacktestDays({ ...market, actions: undefined }), /缺少公司行为/);
  const corrupt = structuredClone(market.days);
  corrupt[15].reference += 1;
  assert.throws(() => prepareBacktestDays({ ...market, days: corrupt }), /除权参考价/);
  const incomplete = structuredClone(market.days);
  incomplete[18].b.pop();
  assert.throws(() => prepareBacktestDays({ ...market, days: incomplete }), /窗口不完整/);

  const store = backtestStore(backtestDir);
  const options = { book: '32', from: days[15].date, symbol, source: market.quote.source, strategy: defaultStrategy };
  const first = runReport(days, options);
  assert.equal(first.report.input.executionResolution, '30分钟撮合');
  assert.ok(first.backtest.trades.length > 0);
  const a = store.save(first.report, market, first.backtest);
  const variant = structuredClone(defaultStrategy);
  variant.version = '2';
  variant.profiles['32'].parameters.betaWeights[0] = .13;
  const second = runReport(days, { ...options, strategy: variant });
  const b = store.save(second.report, market, second.backtest);
  assert.notEqual(a.id, b.id);
  assert.equal(a.snapshot, b.snapshot);
  assert.equal(a.comparisonKey, b.comparisonKey);

  const otherFees = structuredClone(variant);
  otherFees.execution.commissionMin = 8;
  const third = runReport(days, { ...options, strategy: otherFees });
  const c = store.save(third.report, market, third.backtest);
  assert.notEqual(a.comparisonKey, c.comparisonKey);
  assert.equal(store.save(first.report, market, first.backtest).id, a.id);

  const app = createServer({ dataDir, marketDir, backtestDir });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  try {
    const root = 'http://127.0.0.1:' + app.address().port;
    const response = await fetch(root + '/api/bootstrap?symbol=' + symbol);
    assert.equal((await response.json()).strategyRuns.length, 3);
    const selected = await fetch(root + '/api/strategy-trades?symbol=' + symbol + '&run=' + b.id);
    const result = await selected.json();
    assert.equal(result.version, '2');
    assert.deepEqual(result.comparisons.map(comparison => comparison.id), [a.id]);
    const candles = await fetch(root + '/api/candles?symbol=' + symbol + '&run=' + a.id + '&timeframe=1d');
    assert.equal((await candles.json()).rows[0].time.slice(0, 10), a.from);
    const other = await fetch(root + '/api/strategy-trades?symbol=' + instruments[1].symbol + '&run=' + a.id);
    assert.equal(other.status, 404);
  } finally {
    await new Promise(resolve => app.close(resolve));
  }
});
