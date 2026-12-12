// 公开数据与命令行测试：页面接口、模型对比、K线、成交回放与独立配置。
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { resolveBacktestInput, runBacktest } from '../application/backtest-service.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';

const ROOT = new URL('../', import.meta.url);
const defaultStrategy = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
const input = resolveBacktestInput(demoMarket);

test('公开数据支持页面、模型对比、K线和成交回放', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'tradelab-public-'));
  const server = createServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { force: true, recursive: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const get = async route => {
    const response = await fetch(url + route);
    assert.equal(response.status, 200, route);
    return response.json();
  };
  assert.match(await (await fetch(url)).text(), /TradeLab · 短期交易策略工具/);
  const boot = await get('/api/bootstrap');
  assert.match(boot.quote.source, /合成/);
  assert.equal(boot.quote.live, false);
  assert.equal(Object.hasOwn(boot, 'account'), false);
  const catalog = await get('/api/experiments');
  assert.equal(catalog.experiments[0].models.length, 3);
  for (const method of catalog.experiments[0].models) {
    const view = await get('/api/experiment?method=' + method.id);
    assert.equal(view.method.id, method.id);
    assert.ok(view.summary.evaluated > 100);
    assert.equal(view.rows.length, view.range.commonCompleted);
  }
  for (const timeframe of ['1d', '1h', '30m']) {
    const candles = await get('/api/candles?timeframe=' + timeframe);
    assert.ok(candles.rows.length > 100);
    assert.equal(candles.benchmark.rows.length, candles.rows.length);
    assert.equal(candles.sector.rows.length, candles.rows.length);
  }
  const trades = await get('/api/strategy-trades');
  // 合成行情只预置一笔显式本金回放。
  assert.equal(trades.books.length, 1);
  assert.equal(trades.books[0].capital, 100000);
  assert.ok(trades.books.every(book => book.trades.length > 0));
  const post = (route, body) => fetch(url + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const created = await post('/api/records', {
    method: 'manual', origin: '2000-01-03 09:30', target: '2000-01-03 10:30',
    baseline: 10, direction: 1, point: 10.15, source: 'test', basis: 'test',
  });
  assert.equal(created.status, 201);
  const record = await created.json();
  assert.equal(record.retrospective, true);
  assert.equal((await post('/api/evaluations', { forecastId: record.id, actual: 10.2, source: 'test' })).status, 201);
  assert.equal((await post('/api/evaluations', { forecastId: record.id, actual: 10.3, source: 'test' })).status, 409);
  const history = await get('/api/forecasts?dataset=records');
  assert.equal(history.rows[0].actual, 10.2);
  assert.equal((await get('/api/export')).events.length, 2);
  assert.equal((await fetch(url + '/account_state.json')).status, 404);
  assert.equal((await fetch(url + '/api/predict', { method: 'POST' })).status, 409);
});

test('不同模拟本金可重复运行，成交满足 T+1 与现金约束', () => {
  // 合成示例行情成交量有限：20 万以上会被参与率上限挡住，因此这里用两只可成交的本金。
  for (const capital of [100000, 150000]) {
    const a = runBacktest(input, { strategy: defaultStrategy, capital });
    const b = runBacktest(input, { strategy: defaultStrategy, capital });
    assert.deepEqual(a.summary, b.summary);
    assert.equal(a.summary.capital, capital);
    assert.ok(a.trades.length > 0);
    assert.ok(a.summary.minCash >= 0);
    for (const trade of a.trades.filter(trade => trade.side === 'sell')) {
      assert.ok(trade.stamp.slice(0, 10) > trade.lastBuyDate);
    }
  }
});

test('独立策略文件可修改首仓与撮合设置，本金由命令行显式传入', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'tradelab-strategy-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const file = path.join(dataDir, 'b7-v2.json');
  const baseline = runBacktest(input, { strategy: defaultStrategy, capital: 100000 });
  const variant = structuredClone(defaultStrategy);
  variant.version = '2';
  variant.execution.commissionMin = 7;
  variant.rules.betaWeights = [.13, .145, .19];
  await writeFile(file, JSON.stringify(variant));

  const cli = fileURLToPath(new URL('../scripts/replay.mjs', import.meta.url));
  // 不传 --capital 必须报错：策略文件不携带本金，也没有预设资金档。
  assert.throws(() => execFileSync(process.execPath, [cli, '--config', file, '--demo'],
    { encoding: 'utf8', stdio: 'pipe' }), /--capital/);
  const output = execFileSync(process.execPath,
    [cli, '--config', file, '--demo', '--capital', '250000'], { encoding: 'utf8' });
  const report = JSON.parse(output);
  assert.deepEqual(report.strategy, { id: 'B7-High', version: '2', capital: 250000, rules: 'ladder' });
  assert.deepEqual(report.config.rules.betaWeights, [.13, .145, .19]);
  assert.equal(report.config.execution.commissionMin, 7);
  assert.equal(report.summary.capital, 250000);
  assert.notEqual(report.trades[0].qty, baseline.trades[0].qty);
  assert.notEqual(report.trades[0].fee, baseline.trades[0].fee);
  assert.equal(baseline.config.rules.betaWeights[0], .115);
});
