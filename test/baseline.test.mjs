// M0 特征基线：固定重构前可观察的回测行为。
// M1–M7 迁移必须保持这些摘要不变；任何差异都视为行为漂移，需要先定位再继续。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { resolveBacktestInput, runBacktest, runBacktestReport } from '../application/backtest-service.mjs';
import { mapBacktestReplay } from '../application/mappers/backtest-replay.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { digest } from '../shared/digest.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';

// 基线按当前口径采集：策略文件不含本金，回测以显式模拟本金 100,000 元运行。
// 覆盖 summary、成交、周期、订单轨迹、阻断、净值与报告。
const CAPITAL = 100000;
const GOLDEN = {
  summary: 'd2b0a6b4458090ddf7a5f05a6ef7a2b814f6eb60f3794d7e9420bd1043332ad7',
  trades: '753c531bac2985fcc2ad143412b595e80200ab74695d1ec51cddd2743a4b6205',
  cycles: 'd1d591b99a2fe107f054ca9a3f1413ea7477423c8eeb7c6e0503aa13dac991e5',
  orders: '6ad89797c13dce47ba6101aff8718c78926982b07108a7bf25a79bc917eb6587',
  blocks: 'ebf3e6a3045fef0a8c7c46b2b09a4c176683d248b2bf50e266c94719573f49d0',
  daily: 'da2290d933f1a39e079b365c925e68d60ed777c53453a5da3af5e81bc76f9f84',
  marks: '52106f130271dc8b4fe4717abf5ea2727ea6891540df2313fad64288ee56201b',
  book: 'fc191775803981f3114a35820d162409935cd137c236e331eb14187adec495a7',
};

const ROOT = new URL('../', import.meta.url);
const defaultStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
const input = resolveBacktestInput(demoMarket);
const replay = (capital = CAPITAL) => runBacktest(input, { strategy: defaultStrategy, capital });

test('M0 黄金结果：默认策略回测的摘要与轨迹不变', () => {
  const baseline = replay();
  assert.equal(baseline.summary.capital, CAPITAL);
  for (const key of ['summary', 'trades', 'cycles', 'orders', 'blocks', 'daily', 'marks']) {
    assert.equal(digest(baseline[key]), GOLDEN[key], key + ' 摘要发生漂移');
  }
});

test('M0 黄金结果：成交回放 DTO 不变', () => {
  assert.equal(digest(mapBacktestReplay('demo', replay())), GOLDEN.book);
});

test('M0 契约快照：回测报告的字段形状与输入摘要不变', () => {
  const { report } = runBacktestReport(input, {
    strategy: defaultStrategy, capital: CAPITAL, source: 'synthetic', symbol: 'DEMO',
    sourceDigest: createSourceDigest(ROOT),
  });
  assert.deepEqual(Object.keys(report), ['source', 'strategy', 'input', 'config', 'execution', 'summary', 'trades']);
  assert.deepEqual(report.strategy, { id: 'B7-High', version: '1', capital: CAPITAL, rules: 'ladder' });
  assert.equal(report.input.digest, '1a814e3d74c8090c3c3f43ce52ec9677831ed226522c48119c219fd2a73979a0');
  assert.equal(report.input.bars, 1200);
  assert.equal(report.input.fineBars, 1200);
  assert.equal(report.input.executionResolution, '5分钟撮合');
  assert.deepEqual(Object.keys(report.input), ['symbol', 'digest', 'engineHash', 'rulesHash', 'executionResolution', 'bars', 'fineBars']);
  assert.deepEqual(Object.keys(report.config), ['rules', 'risk', 'execution']);
  assert.deepEqual(Object.keys(report.summary), [
    'id', 'capital', 'from', 'to', 'net', 'liquidationNet', 'returnPct', 'cash', 'shares', 'fees', 'realized',
    'unrealized', 'average', 'breakeven', 'target', 'maxDDPct', 'lowBoundDDPct', 'maxShares', 'maxDeployed',
    'minCash', 'exposedFraction', 'meanExposure', 'worstCycleFloatingLoss', 'closedCycles', 'profitableCycles',
    'lossCycles', 'longestClosedDays', 'openHeldDays', 'buys', 'pausedChecks', 'cashBlocks', 'capBlocks',
  ]);
  assert.deepEqual(Object.keys(report.trades[0]), [
    'step', 'signalAt', 'observation', 'slot', 'threshold', 'branch', 'side', 'stamp', 'qty', 'limit',
    'volScale', 'expires', 'price', 'fee', 'cashAfter', 'sharesAfter', 'fillWindowEnd', 'fillType',
  ]);
});

test('M0 契约快照：HTTP DTO 字段形状不变', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'tradelab-baseline-'));
  const server = createServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const get = async route => (await fetch(url + route)).json();

  const boot = await get('/api/bootstrap');
  assert.deepEqual(Object.keys(boot), ['symbol', 'name', 'firstDate', 'snapshotDate', 'quote', 'synthetic',
    'strategyReplay', 'strategyRuns', 'instruments', 'timezone', 'methods', 'contract', 'schedule']);
  assert.deepEqual(Object.keys(boot.strategyRuns[0]), ['id', 'strategy', 'version', 'capital', 'from', 'to', 'source']);
  assert.deepEqual(Object.keys(boot.quote), ['price', 'change', 'open', 'high', 'low', 'asOf', 'source', 'live']);

  const catalog = await get('/api/experiments');
  assert.deepEqual(Object.keys(catalog.experiments[0]), ['id', 'name', 'description', 'defaultMatched', 'models']);
  assert.deepEqual(Object.keys(catalog.experiments[0].models[0]),
    ['id', 'name', 'available', 'note', 'from', 'to', 'count', 'evaluated']);

  const view = await get('/api/experiment?method=zero');
  assert.deepEqual(Object.keys(view), ['experiment', 'method', 'range', 'scope', 'rows', 'summary', 'paper', 'comparison', 'pending']);
  assert.deepEqual(Object.keys(view.rows[0]), ['id', 'method', 'methodName', 'origin', 'target', 'issued', 'baseline',
    'point', 'low', 'high', 'direction', 'actual', 'cohort', 'source', 'basis', 'intervalType',
    'directionHit', 'error', 'baselineError', 'intervalHit']);
  assert.deepEqual(Object.keys(view.summary), ['count', 'evaluated', 'hits', 'accuracy', 'mae', 'baselineMAE',
    'maeReturnPP', 'baselineReturnMAE', 'majorityAccuracy', 'coverage', 'intervalCount', 'pointCount', 'days']);

  const candles = await get('/api/candles?timeframe=1h');
  assert.deepEqual(Object.keys(candles), ['timeframe', 'until', 'rows', 'source', 'clock', 'live',
    'priceAdjustment', 'asOf', 'benchmark', 'sector']);
  assert.deepEqual(Object.keys(candles.rows[0]), ['time', 'open', 'high', 'low', 'close', 'volume']);
  assert.deepEqual(Object.keys(candles.benchmark), ['symbol', 'name', 'unit', 'source', 'rows', 'asOf']);

  const trades = await get('/api/strategy-trades');
  assert.deepEqual(Object.keys(trades), ['strategy', 'version', 'symbol', 'from', 'to', 'source', 'books']);
  assert.deepEqual(Object.keys(trades.books[0]), ['id', 'capital', 'starterPct', 'net', 'returnPct',
    'maxDDPct', 'maxDeployed', 'finalShares', 'trades']);
  assert.deepEqual(Object.keys(trades.books[0].trades[0]), ['kind', 'time', 'price', 'shares', 'holdings', 'fee', 'net', 'reason']);
});
