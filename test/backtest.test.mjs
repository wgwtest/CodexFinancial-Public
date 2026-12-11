// 回测链路测试：配置校验、规则可插拔、行情缓存回测与结果保存。
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { resolveBacktestInput, runBacktest, runBacktestReport, saveBacktestResult } from '../application/backtest-service.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../market/adapters/backtest-input.mjs';
import { demoDays, demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { digest } from '../shared/digest.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';
import { legacyReplayPresets } from '../strategy/legacy-replay-presets.mjs';

const ROOT = new URL('../', import.meta.url);
const defaultStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
const input = resolveBacktestInput(demoMarket);
const replay = (profileId, strategy = defaultStrategy) => runBacktest(input, { strategy, profileId });

test('v2 配置按分组拒绝未知参数、非法值与错误的撮合设置', () => {
  const unknown = structuredClone(defaultStrategy);
  unknown.rules.betaMaxHlod = 1;
  assert.throws(() => replay('32', unknown), /rules 中有未知参数 betaMaxHlod/);

  const badWeight = { ...structuredClone(defaultStrategy), profiles: legacyReplayPresets(defaultStrategy) };
  badWeight.profiles['32'].rules.betaWeights[0] = -.1;
  assert.throws(() => replay('32', badWeight), /profiles\.32\.rules\.betaWeights/);

  const badDelay = structuredClone(defaultStrategy);
  badDelay.execution.delay = 9;
  assert.throws(() => replay('32', badDelay), /execution\.delay/);

  const crossGroup = structuredClone(defaultStrategy);
  crossGroup.risk.betaWeights = [.1, .1, .1];
  assert.throws(() => replay('32', crossGroup), /risk 中有未知参数 betaWeights/);

  const legacy = { ...structuredClone(defaultStrategy), parameters: {} };
  assert.throws(() => replay('32', legacy), /未知字段 parameters/);
});

test('替换规则集合无需修改引擎，阶梯策略输出保持基线', () => {
  const baseline = replay('32');
  assert.equal(digest(baseline.summary), '4b75f9329aecacc220fcfe903fb80b5cdcb87cf3c6f8da321115af496796dd6d');
  assert.equal(digest(baseline.trades), 'd198f6c52c60da76fe76ce9d90ac475d7ea2ee0a5529c638628307858b6c606b');

  const hold = { schema: 'StrategyConfig/v2', id: 'Hold', version: '1', ruleSet: 'hold',
    rules: {}, risk: {}, profiles: { '32': { capital: baseline.summary.capital } } };
  const quiet = replay('32', hold);
  assert.equal(quiet.trades.length, 0);
  assert.equal(quiet.summary.cash, baseline.summary.capital);
  assert.equal(quiet.summary.shares, 0);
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
  const directory = await mkdtemp(path.join(tmpdir(), 'tradelab-replay-pipeline-'));
  const marketDir = path.join(directory, 'market');
  const backtestDir = path.join(directory, 'backtests');
  const dataDir = path.join(directory, 'personal');
  await mkdir(marketDir);
  t.after(() => rm(directory, { recursive: true, force: true }));

  const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', ROOT));
  const instruments = catalog.list();
  for (const instrument of instruments) {
    await writeFile(path.join(marketDir, instrument.symbol + '.json'), JSON.stringify(fixture(instrument)));
  }
  const symbol = instruments[0].symbol;
  const markets = createMarketRepository({ directory: marketDir, catalog });
  const market = markets.get(symbol);
  const days = toBacktestInput(market).days;
  assert.equal(days[13].atrBefore, null);
  assert.ok(days[14].atrBefore > 0);
  assert.throws(() => toBacktestInput({ ...market, actions: undefined }), /缺少公司行为/);
  const corrupt = structuredClone(market.days);
  corrupt[15].reference += 1;
  assert.throws(() => toBacktestInput({ ...market, days: corrupt }), /除权参考价/);
  const incomplete = structuredClone(market.days);
  incomplete[18].b.pop();
  assert.throws(() => toBacktestInput({ ...market, days: incomplete }), /窗口不完整/);

  const repository = createBacktestRepository(backtestDir);
  const sourceDigest = createSourceDigest(ROOT);
  const options = { profileId: '32', from: days[15].date, symbol, source: market.quote.source, strategy: defaultStrategy };
  const report = (strategy = defaultStrategy) => runBacktestReport(
    { schema: 'BacktestInput/v1', symbol, days }, { ...options, strategy, sourceDigest });
  const save = result => saveBacktestResult(repository, { ...result, market });

  const first = report();
  assert.equal(first.report.input.executionResolution, '30分钟撮合');
  assert.ok(first.backtest.trades.length > 0);
  const a = save(first);
  const variant = { ...structuredClone(defaultStrategy), profiles: legacyReplayPresets(defaultStrategy) };
  variant.version = '2';
  variant.profiles['32'].rules.betaWeights[0] = .13;
  const b = save(report(variant));
  assert.notEqual(a.id, b.id);
  assert.equal(a.snapshot, b.snapshot);
  assert.equal(a.comparisonKey, b.comparisonKey);

  const otherFees = structuredClone(variant);
  otherFees.execution.commissionMin = 8;
  const c = save(report(otherFees));
  assert.notEqual(a.comparisonKey, c.comparisonKey);
  assert.equal(save(first).id, a.id);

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
