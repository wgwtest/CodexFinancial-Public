import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { backtestForm, overview } from '../public/views/overview.mjs';
import { shell } from '../public/views/shell.mjs';
import { createAppStore } from '../public/state/app-store.mjs';
import { resolveBacktestInput, runBacktest } from '../application/backtest-service.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';

test('策略文件只定义规则，回测本金作为独立实参注入', () => {
  const directory = new URL('../strategy/config/', import.meta.url);
  for (const file of readdirSync(directory).filter(name => name.endsWith('.json'))) {
    const strategy = JSON.parse(readFileSync(new URL(file, directory), 'utf8'));
    assert.equal(Object.hasOwn(strategy, 'profiles'), false, file);
    assert.equal(Object.hasOwn(strategy, 'capital'), false, file);
    assert.equal(strategy.rules.betaWeights[0], .115, file);
    const input = resolveBacktestInput(demoMarket);
    const first = runBacktest(input, { strategy, capital: 100000 });
    const second = runBacktest(input, { strategy, capital: 173246.58 });
    assert.deepEqual(first.config, second.config);
    assert.deepEqual([first.summary.capital, second.summary.capital], [100000, 173246.58]);
  }
});

test('按人民币运行并保存回测，换本金时保留同一套策略和撮合规则', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tradelab-capital-'));
  const backtestDir = path.join(root, 'backtests');
  const server = createServer({ backtestDir, marketDir: path.join(root, 'market'), dataDir: path.join(root, 'personal') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const launch = (command, origin = base) => fetch(base + '/api/backtests?symbol=DEMO', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(command),
  });
  const command = { strategyFile: 'b7-high-window.json', capital: 100000 };
  const first = await launch(command);
  assert.equal(first.status, 201);
  const a = await first.json();
  const second = await launch({ ...command, capital: 200000 });
  assert.equal(second.status, 201);
  const b = await second.json();
  assert.notEqual(a.id, b.id);
  assert.equal(a.strategyHash, b.strategyHash);
  assert.notEqual(a.comparisonKey, b.comparisonKey);
  assert.equal(a.strategy, 'B7-High-Window');
  assert.deepEqual([a.metrics.capital, b.metrics.capital], [100000, 200000]);
  assert.deepEqual([a.from, a.to, a.snapshot], [b.from, b.to, b.snapshot]);
  const repo = createBacktestRepository(backtestDir);
  const small = repo.get(a.id, 'DEMO'), large = repo.get(b.id, 'DEMO');
  for (const key of ['rules', 'risk', 'execution']) assert.deepEqual(small.config[key], large.config[key]);
  assert.equal(small.config.rules.betaWeights[0], .115);
  assert.equal((await (await launch(command)).json()).id, a.id);
  const replayUrl = base + '/api/strategy-trades?symbol=DEMO&run=' + a.id;
  const replay = await (await fetch(replayUrl)).json();
  assert.deepEqual(replay.priceWindows, small.facts.priceWindows);
  assert.ok(replay.priceWindows.some(window => window.buy > 0));
  assert.ok(replay.priceWindows.some(window => window.arm > 0 || window.sell > 0));
  const runFile = path.join(backtestDir, 'v3', 'runs', a.id + '.json');
  for (const invalid of [{ ...small, schema: 'BacktestResult/v2' },
    { ...small, facts: { ...small.facts, priceWindows: [] } }, { ...small, sessions: [] }]) {
    await writeFile(runFile, JSON.stringify(invalid));
    assert.equal((await fetch(replayUrl)).status, 404);
  }
  await writeFile(runFile, JSON.stringify(small));
  assert.equal((await launch({ ...command, profileId: '32' })).status, 400);
  assert.equal((await fetch(base + '/api/candles?symbol=DEMO&timeframe=1d&run=' + a.id)).status, 200);
  assert.equal((await launch({ ...command, capital: -1 })).status, 400);
  assert.equal((await launch({ ...command, capital: 10000.001 })).status, 400);
  assert.equal((await launch({ ...command, strategyFile: 'missing.json' })).status, 404);
  assert.equal((await launch(command, 'http://example.org')).status, 403);
  assert.equal(repo.list('DEMO').length, 2);
});

test('顶栏只有一个策略入口，结果区为六项指标各显示一个数值', () => {
  const olderRun = { id: 'legacy', strategy: 'B7-High', version: '1', metrics: { capital: 78784 } };
  const exactRun = { ...olderRun, id: 'exact', metrics: { capital: 100000 } };
  const scheme = { file: 'b7-high.json', id: 'B7-High', version: '1', active: true, valid: true };
  const { state, actions } = createAppStore({ page: 'overview', strategyView: null, timeframe: '1h' });
  actions.applySchemes({ active: scheme.file, strategies: [scheme] });
  actions.applyBootstrap({ strategyRuns: [olderRun, exactRun], firstDate: '2026-01-05', snapshotDate: '2026-12-09',
    symbol: '002368.SZ', instruments: [], quote: { asOf: '2026-12-09 15:00:00' } }, []);
  assert.equal(state.strategyView, 'exact');
  actions.applyReplay({ books: [{ id: 'exact', capital: 100000, liquidationNet: 4321.01, liquidationReturnPct: 4.32101, counts: { buy: 1, add: 0, sell: 0 }, tradedDays: 1,
    maxDDPct: 2.4, maxDeployed: 12500, finalShares: 100,
    trades: [{ time: '2026-05-05 10:00:00', kind: 'buy' }] }] }, null);
  const result = overview(state, '');
  const html = shell(state, result, backtestForm(state));
  const [top] = html.split('</header>');
  assert.match(top, /模拟本金（元）/);
  assert.match(top, /value="100000"/);
  assert.match(top, /运行回测/);
  assert.equal((html.match(/name="strategyFile"/g) ?? []).length, 1);
  assert.doesNotMatch(result, /<select|32 情景|64 情景|B7-High|strategy-metric-note/);
  assert.equal((result.match(/<dt>/g) ?? []).length, 6);
  assert.equal((result.match(/<dd(?:\s|>)/g) ?? []).length, 6);
  assert.match(result, /初始本金[\s\S]*100,000[\s\S]*扣费净盈亏[\s\S]*\+4,321.01[\s\S]*净收益率[\s\S]*\+4.32%/);
  actions.openRun('legacy');
  assert.equal(state.backtestCapital, '78784');
  assert.equal(state.backtestStrategyFile, 'b7-high.json');
});
