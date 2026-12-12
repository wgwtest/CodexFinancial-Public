import { createValidationRepository } from '../storage/validation-repository.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm, cp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server.mjs';
import { resolveBacktestInput, runBacktest } from '../application/backtest-service.mjs';
import { createValidationSession } from '../application/validation-session.mjs';
import { readWorkspace } from '../application/workspace-service.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { createWorkspaceController } from '../public/controllers/workspace.mjs';
import { createAppStore } from '../public/state/app-store.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { buildEngineConfig, runStrategyBacktest } from '../strategy/backtest.mjs';
import { runBacktest as simulate } from '../strategy/core/backtest-engine.mjs';
import { conservativeExecution as execution } from '../strategy/execution/conservative-execution.mjs';
import { holdRuleSet } from '../strategy/rules/fixtures/hold-rule-set.mjs';

const root = new URL('../', import.meta.url);
const input = resolveBacktestInput(demoMarket);
const fixture = ruleSet => ({ schema: 'StrategyConfig/v2', id: ruleSet, version: '1', ruleSet });
const capital = 100000;
const ladder = JSON.parse(await readFile(new URL('strategy/config/b7-high.json', root), 'utf8'));
async function temp(t) {
  const folder = await mkdtemp(path.join(tmpdir(), 'tradelab-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('窗口开始只能看历史，窗口关闭后才看到当前价格，未来变动不重写早先委托', () => {
  const seen = [];
  const ruleSet = {
    ...holdRuleSet,
    createFeatures: () => ({
      open(day) {
        assert.deepEqual(day.b, []);
        assert.equal(day.close, undefined);
        assert.equal(day.open, undefined);
      },
      close(day) { assert.equal(day.b.length, 8); },
    }),
    planEntry({ clock, market, portfolio }) {
      assert.equal(market.day.b.length, clock.barIndex);
      assert.equal(market.day.close, undefined);
      assert.equal(market.day.open, clock.barIndex ? market.day.b[0].o : undefined);
      assert.throws(() => { portfolio.cash = 0; }, TypeError);
      if (clock.barIndex) {
        assert.equal(clock.knownUntil, market.day.b.at(-1).stamp);
        assert.throws(() => { market.day.b[0].c = 1; }, TypeError);
      }
      seen.push(clock.stamp);
    },
    onBarClose(event, { clock, market }) {
      assert.equal(clock.knownUntil, market.day.b.at(-1).stamp);
      assert.equal(market.day.b.length, clock.barIndex + 1);
    },
  };
  simulate(input.days, { symbol: input.symbol, config: buildEngineConfig(fixture('hold')), execution, capital, ruleSet, start: 1, end: 2 });
  assert.equal(seen.length, 16);
  const altered = structuredClone(input);
  const bar = altered.days[60].b[0];
  bar.h += 10;
  delete bar.fine;
  const before = source => runBacktest(source, { strategy: ladder, capital }).orders
    .filter(row => row.stamp.slice(0, 10) < altered.days[60].date);
  assert.ok(before(input).length);
  assert.deepEqual(before(input), before(altered));
});

test('诊断开关不改变事实统计，坏输入和越界请求直接失败', () => {
  const result = trace => runStrategyBacktest(input.days, { symbol: input.symbol, capital: 100, strategy: ladder, trace });
  const traced = result(true);
  assert.ok(traced.summary.cashBlocks > 0);
  assert.deepEqual(traced.summary, result(false).summary);
  const bad = structuredClone(input);
  bad.days[1].b[0].fine[1].v++;
  assert.throws(() => runBacktest(bad, { strategy: ladder, capital }), /OHLCV/);
  assert.throws(() => runBacktest(input, { strategy: ladder, capital, from: '2020-01-01' }), /覆盖/);
  assert.throws(() => runBacktest(input, { strategy: ladder, profileId: '32' }), /profileId/);
});

test('验证会话隔离留出段，只对锁定配置开放一次', async t => {
  const folder = await temp(t);
  const open = () => createValidationSession(input, request, createSourceDigest(root), createValidationRepository(folder));
  const span = (a, b) => ({ from: input.days[a].date, to: input.days[b].date });
  const periods = { train: span(0, 24), validation: span(25, 49), holdout: span(50, 74) };
  const request = { periods, strategies: [fixture('hold'), fixture('fixed')], capital };
  const session = open();
  assert.ok(session.results.every(row => !('holdout' in row) && row.validation.summary.to === periods.validation.to));
  assert.throws(() => session.finalize('undisclosed'), /锁定/);
  assert.equal(session.finalize(session.results[0].id).summary.from, periods.holdout.from);
  assert.throws(() => session.finalize(session.results[1].id), /锁定/);
  const reopened = open();
  assert.throws(() => reopened.finalize(reopened.results[1].id), /重叠/);
  request.capital *= 2;
  periods.holdout = span(74, 78);
  const overlap = open();
  assert.throws(() => overlap.finalize(overlap.results[0].id), /重叠/);
  periods.validation = span(25, 51);
  assert.throws(open, /重叠/);
  periods.validation = span(23, 40);
  assert.throws(() => open(), /互斥/);
});

test('现金、一手与 B7 经 CLI、网页及直接调用一致，离线读取不访问当前行情', async t => {
  const folder = await temp(t);
  const dir = name => path.join(folder, name);
  const backtestDir = dir('runs'), dataDir = dir('personal'), marketDir = dir('market');
  await mkdir(dir('config'));
  const cli = fileURLToPath(new URL('scripts/replay.mjs', root));
  const app = createServer({ backtestDir, dataDir, marketDir, strategyFile: dir('config/missing.json') });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.close(resolve)));
  const base = 'http://127.0.0.1:' + app.address().port;
  const repo = createBacktestRepository(backtestDir);
  for (const strategy of [fixture('hold'), fixture('fixed'), ladder]) {
    const strategyFile = strategy.ruleSet + '.json';
    const file = dir('config/' + strategyFile);
    await writeFile(file, JSON.stringify(strategy));
    const res = await fetch(base + '/api/backtests?symbol=DEMO', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capital, strategyFile }) });
    const meta = await res.json();
    assert.equal(res.status, 201, JSON.stringify(meta));
    const flags = [cli, '--config', file, '--demo', '--capital', String(capital), '--save'];
    const cliReport = JSON.parse(execFileSync(process.execPath, flags, { encoding: 'utf8', env: {
      ...process.env, TRADELAB_MARKET_DIR: marketDir, TRADELAB_BACKTEST_DIR: backtestDir, TRADELAB_PERSONAL_DIR: dataDir,
    } }));
    assert.equal(meta.id, cliReport.saved.id);
    const direct = runBacktest(input, { strategy, capital });
    assert.deepEqual(direct.summary, cliReport.summary);
    assert.deepEqual(JSON.parse(JSON.stringify(direct.trades)), cliReport.trades);
    const read = view => readWorkspace({ view, backtests: repo, symbol: 'DEMO', query: { run: meta.id } });
    const replay = read('replay');
    assert.ok(read('candles').rows.length);
    assert.equal(replay.books[0].trades.length, direct.trades.length);
    if (strategy.ruleSet === 'fixed') {
      assert.deepEqual(direct.trades.map(row => row.qty), [100, 100]);
      assert.equal(direct.trades[1].orderType, 'market');
      assert.equal(Object.hasOwn(direct.trades[1], 'limit'), false);
    }
    for (const trade of direct.trades) {
      const events = replay.events.filter(event => event.orderId === trade.orderId);
      assert.deepEqual(events.map(event => event.type), ['signal', 'submitted', 'filled']);
    }
  }
  for (const module of ['contracts/run-request', 'controllers/backtest', 'controllers/workspace', 'views/forecast-scores']) {
    assert.equal((await fetch(base + '/' + module + '.mjs')).status, 200);
  }
  assert.notEqual(spawnSync(process.execPath, [cli, '--demo', '32']).status, 0);
});

test('可移除阶梯插件，依赖检查能发现故意越界的写入和跨层导入', async t => {
  const folder = await temp(t);
  for (const name of ['strategy', 'contracts', 'shared']) {
    await cp(new URL(name, root), path.join(folder, name), { recursive: true,
      filter: src => path.basename(src) !== 'ladder' });
  }
  const code = "import {ruleSets} from './strategy/rules/registry.mjs';console.log(Object.keys(ruleSets).sort().join(','));";
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: folder, encoding: 'utf8' }).trim(), 'fixed,hold');
  await mkdir(path.join(folder, 'scripts'));
  await mkdir(path.join(folder, 'server'));
  const check = path.join(folder, 'scripts/check-dependencies.mjs');
  await cp(new URL('scripts/check-dependencies.mjs', root), check);
  await writeFile(path.join(folder, 'server/bad.mjs'), "import '../storage/store.mjs'; fs.writeFileSync('x', 'y')");
  const result = spawnSync(process.execPath, [check], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /写入调用/);
  assert.match(result.stderr, /storage/);
});

test('回测主页面不访问预测接口，过期请求不覆盖新回放', async () => {
  const store = createAppStore({ page: 'overview', strategyView: 'one', timeframe: '1h' });
  let release;
  const api = {
    strategyTrades: id => id === 'one' ? new Promise(resolve => { release = resolve; }) : { id },
    candles: ({ run }) => ({ run }),
    experiments() { throw new Error('预测数据不可用'); },
  };
  const refresh = createWorkspaceController({ api, ...store });
  const first = refresh();
  store.actions.setBacktestForm({ strategyView: 'two' });
  assert.ok(await refresh());
  release({ id: 'one' });
  assert.equal(await first, false);
  assert.equal(store.state.tradeReplay.id, 'two');
  assert.equal(store.state.candles.run, 'two');
});
