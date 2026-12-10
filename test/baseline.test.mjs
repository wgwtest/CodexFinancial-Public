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

// 基线采集自提交 9e0ce1d（重构前实现），覆盖 summary、成交、周期、订单轨迹、阻断、净值与报告。
const GOLDEN = {
  summary: '4b75f9329aecacc220fcfe903fb80b5cdcb87cf3c6f8da321115af496796dd6d',
  trades: 'd198f6c52c60da76fe76ce9d90ac475d7ea2ee0a5529c638628307858b6c606b',
  cycles: '9e1b39111af481446cc01e11440463925cffd6a3da9f49dc0cc4ec003a9d4bbb',
  orders: '308cb2242bc813cd0f6a37754451cf3182ce0fe3f376b3705e26268979eb8adc',
  blocks: 'e84da041bf664279974dd70ee545086716097c7b395f4f2b94bb74e0a0b83630',
  daily: '1a60643258852ba73988c24b45ab7b1e98e75b21b3b7606c1338d690770b282e',
  marks: 'd6d499332d45b701242bf784b73afbce8aed83d12bfcf561d94e5c17808836c9',
  book32: 'da257a6aa0598f768fd9d51c367da9e6680737c52df5accb48d0db741c9065a9',
  book64: '3d909bda744ff2af8810251b09dd8b0437eb32c92c1b5c4666027c8814344a69',
};

const ROOT = new URL('../', import.meta.url);
const defaultStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
const input = resolveBacktestInput(demoMarket);
const replay = profileId => runBacktest(input, { strategy: defaultStrategy, profileId });

test('M0 黄金结果：默认策略回测的摘要与轨迹不变', () => {
  const baseline = replay('32');
  for (const key of ['summary', 'trades', 'cycles', 'orders', 'blocks', 'daily', 'marks']) {
    assert.equal(digest(baseline[key]), GOLDEN[key], key + ' 摘要发生漂移');
  }
});

test('M0 黄金结果：两个资金情景的成交回放 DTO 不变', () => {
  assert.equal(digest(mapBacktestReplay('32', replay('32'))), GOLDEN.book32);
  assert.equal(digest(mapBacktestReplay('64', replay('64'))), GOLDEN.book64);
});

test('M0 契约快照：回测报告的字段形状与输入摘要不变', () => {
  const { report } = runBacktestReport(input, {
    strategy: defaultStrategy, profileId: '32', source: 'synthetic', symbol: 'DEMO',
    sourceDigest: createSourceDigest(ROOT),
  });
  assert.deepEqual(Object.keys(report), ['source', 'strategy', 'input', 'config', 'execution', 'summary', 'trades']);
  assert.deepEqual(report.strategy, { id: 'B7-High', version: '1', profile: '32', rules: 'ladder' });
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
  assert.deepEqual(Object.keys(boot.strategyRuns[0]), ['id', 'strategy', 'version', 'profile', 'from', 'to', 'source']);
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
