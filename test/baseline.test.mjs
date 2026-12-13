import { verifyPriceBaseline } from '../scripts/verification/price-baseline.mjs';
// 固定成交、权益、周期与价格线。DTO 与事件格式按当前合同另行验收。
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

// 从 15ca1b0 的人民币入口采集，与新版本共用的交易事实。
const GOLDEN = {
  fills: ['d9e992d31e31c721870cec6b8dd14e13723445831a48d45276ec6327087d0379',
    '938a08db6cbad2d4240846db94379d1d103c75f82f1cfc29bc0cee19ef340327'],
  priceWindows: 'f2c00c7d466f5da27ec99e1546f848223248d1980f8dbcaa56526e8451501033',
  cycles: '9e1b39111af481446cc01e11440463925cffd6a3da9f49dc0cc4ec003a9d4bbb',
  daily: '1a60643258852ba73988c24b45ab7b1e98e75b21b3b7606c1338d690770b282e',
  marks: 'd6d499332d45b701242bf784b73afbce8aed83d12bfcf561d94e5c17808836c9',
};

const ROOT = new URL('../', import.meta.url);
const defaultStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
const input = resolveBacktestInput(demoMarket);
const replay = capital => runBacktest(input, { strategy: defaultStrategy, capital });

test('M0 黄金结果：默认策略回测的摘要与轨迹不变', () => {
  const baseline = replay(78784);
  for (const key of ['cycles', 'priceWindows', 'daily', 'marks']) {
    assert.equal(digest(key === 'priceWindows' ? verifyPriceBaseline(baseline) : baseline[key]), GOLDEN[key], key + ' 摘要发生漂移');
  }
});

test('两个本金的原始成交与重构前一致，回放投影使用相同的成交事实', () => {
  for (const [i, capital] of [78784, 157568].entries()) {
    const facts = replay(capital);
    assert.equal(digest(facts.trades.map(t => [t.side, t.stamp, t.fillWindowEnd, t.price, t.qty, t.fee, t.net, t.reason])), GOLDEN.fills[i]);
    const book = mapBacktestReplay('test', facts);
    assert.deepEqual(book.trades.map(t => [t.time, t.shares, t.price]), facts.trades.map(t => [t.fillWindowEnd, t.qty, t.price]));
  }
});

test('报告合同及输入摘要', () => {
  const { report } = runBacktestReport(input, {
    strategy: defaultStrategy, capital: 78784, source: 'synthetic', symbol: 'DEMO',
    sourceDigest: createSourceDigest(ROOT),
  });
  assert.deepEqual(Object.keys(report), ['source', 'strategy', 'input', 'config', 'execution', 'summary', 'trades']);
  assert.deepEqual(report.strategy, { id: 'B7-High', version: '1', rules: 'ladder' });
  assert.equal(report.input.digest, '1a814e3d74c8090c3c3f43ce52ec9677831ed226522c48119c219fd2a73979a0');
  assert.equal(report.input.bars, 1200);
  assert.equal(report.input.fineBars, 1200);
  assert.equal(report.input.executionResolution, '5分钟撮合');
  assert.deepEqual(Object.keys(report.input), ['symbol', 'digest', 'engineHash', 'rulesHash', 'rangeDifferences', 'quality', 'tradingRules', 'executionResolution', 'bars', 'fineBars']);
  assert.deepEqual(Object.keys(report.config), ['rules', 'risk', 'execution']);
  assert.deepEqual(Object.keys(report.summary), [
    'ruleSet', 'capital', 'from', 'to', 'markedNet', 'liquidationNet', 'markedReturnPct', 'liquidationReturnPct', 'cash', 'shares', 'fees', 'realized',
    'unrealized', 'average', 'breakeven', 'target', 'maxDDPct', 'lowBoundDDPct', 'maxShares', 'maxDeployed',
    'minCash', 'exposedFraction', 'meanExposure', 'worstCycleFloatingLoss', 'closedCycles', 'profitableCycles',
    'lossCycles', 'longestClosedDays', 'openHeldDays', 'buys', 'cashBlocks', 'capBlocks', 'blockedBy',
  ]);
  assert.deepEqual(Object.keys(report.trades[0]), [
    'step', 'signalAt', 'observation', 'slot', 'threshold', 'branch', 'side', 'stamp', 'qty', 'limit',
    'volScale', 'expires', 'orderId', 'orderType', 'resting', 'knownUntil', 'entryKind', 'price', 'fee', 'cashAfter', 'sharesAfter', 'fillWindowEnd', 'fillType',
  ]);
});

test('HTTP DTO 合同', async t => {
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
  assert.deepEqual(Object.keys(boot.strategyRuns[0]), ['id', 'strategy', 'version', 'metrics', 'demo', 'from', 'to', 'source']);
  assert.deepEqual(Object.keys(boot.quote), ['price', 'change', 'open', 'high', 'low', 'asOf', 'source', 'live']);

  const catalog = await get('/api/experiments');
  assert.deepEqual(Object.keys(catalog.experiments[0]), ['id', 'name', 'description', 'defaultMatched', 'models']);
  assert.deepEqual(Object.keys(catalog.experiments[0].models[0]),
    ['id', 'name', 'available', 'note', 'from', 'to', 'count', 'evaluated']);

  const view = await get('/api/experiment?method=zero');
  assert.deepEqual(Object.keys(view), ['experiment', 'method', 'range', 'scope', 'rows', 'summary', 'comparison', 'pending']);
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
  assert.deepEqual(Object.keys(trades), ['schema', 'strategy', 'version', 'symbol', 'from', 'to', 'source', 'books', 'decisionTrace', 'priceWindows', 'events', 'comparisons']);
  assert.deepEqual(Object.keys(trades.books[0]), ['id', 'capital', 'markedNet', 'markedReturnPct', 'liquidationNet', 'liquidationReturnPct',
    'maxDDPct', 'maxDeployed', 'finalShares', 'counts', 'tradedDays', 'trades']);
  assert.deepEqual(Object.keys(trades.books[0].trades[0]), ['kind', 'orderId', 'orderType', 'time', 'price', 'shares', 'holdings', 'fee', 'net', 'reason']);
});

test('远端 5a8d047 显式本金 10 万元的周期、逐日与逐窗权益保持一致', () => {
  const expected = {
    cycles: 'd1d591b99a2fe107f054ca9a3f1413ea7477423c8eeb7c6e0503aa13dac991e5',
    daily: 'da2290d933f1a39e079b365c925e68d60ed777c53453a5da3af5e81bc76f9f84',
    marks: '52106f130271dc8b4fe4717abf5ea2727ea6891540df2313fad64288ee56201b',
  };
  const baseline = replay(100000);
  assert.equal(baseline.summary.capital, 100000);
  for (const key of ['cycles', 'daily', 'marks']) assert.equal(digest(key === 'priceWindows' ? verifyPriceBaseline(baseline) : baseline[key]), expected[key], key);
});
