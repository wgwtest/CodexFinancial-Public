import { replayQuality } from '../public/views/replay-quality.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPortfolioLedger } from '../strategy/core/portfolio-ledger.mjs';
import { runBacktest } from '../strategy/core/backtest-engine.mjs';
import { conservativeExecution as execution } from '../strategy/execution/conservative-execution.mjs';
import { holdRuleSet } from '../strategy/rules/fixtures/hold-rule-set.mjs';
import { assertOrderIntent } from '../strategy/contracts/rule-set.mjs';
import { tradingPolicy } from '../contracts/trading-policy.mjs';
import { demoDays } from '../market/adapters/synthetic-market.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { auditMarket } from '../market/audit.mjs';
import { createValidationRepository } from '../storage/validation-repository.mjs';
import { createValidationSession } from '../application/validation-session.mjs';

const root = new URL('../', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('examples/validation-demo.json', root)));
function temp(t) {
  const folder = mkdtempSync(path.join(tmpdir(), 'tradelab-audit-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('主板、创业板分时段匹配涨跌幅，未覆盖板块和特殊状态停止', () => {
  const day = { date: '2020-08-24', reference: 10 };
  const policy = tradingPolicy('300001.SZ', day);
  assert.equal(policy.upper, 12);
  assert.equal(policy.lower, 8);
  assert.equal(tradingPolicy('300001.SZ', { ...day, date: '2020-08-21' }).upper, 11);
  assert.equal(tradingPolicy('600519.SH', { ...day, reference: 10.05 }).upper, 11.06);
  assert.throws(() => tradingPolicy('688001.SH', day), /未支持/);
  assert.throws(() => tradingPolicy('002368.SZ', { ...day, tradingStatus: 'ST' }), /未支持/);
  const trade = policy => execution.tryFill({ side: 'buy', qty: 100, type: 'limit', limit: 11.6 }, {
    day: { ...day, policy }, bars: [{ o: 11.4, h: 11.6, l: 11.35, v: 50000, stamp: day.date + ' 10:00:00' }],
  }, execution.defaults);
  assert.equal(trade(tradingPolicy('002368.SZ', day)), null);
  assert.equal(trade(policy).price, 11.41);
});

test('昨日买入，今日补仓，同日允许卖旧股且不允许超卖或指定新批次', () => {
  const ruleSet = {
    ...holdRuleSet,
    planEntry({ clock, market }) {
      if (clock.barIndex !== 1) return null;
      return { order: { side: 'buy', qty: 100, limit: market.day.policy.upper,
        signalAt: clock.knownUntil, stamp: clock.stamp, expires: 1 } };
    },
    planExit({ clock, portfolio }) {
      if (clock.dayIndex !== 1 || clock.barIndex < 2 || clock.barIndex > 4) return { age: 0 };
      assert.equal(portfolio.sellableShares, 100);
      assert.equal(portfolio.lockedShares, 100);
      return { age: 1, sell: { useLastLot: clock.barIndex === 3,
        intent: { type: 'market', qty: clock.barIndex === 2 ? 200 : 100, reason: 'test' } } };
    },
  };
  const result = runBacktest(demoDays, { ruleSet, execution, config: { execution: execution.defaults },
    symbol: 'DEMO', capital: 100000, end: 1 });
  assert.deepEqual(result.trades.map(t => t.side), ['buy', 'buy', 'sell']);
  assert.equal(result.summary.blockedBy.t_plus_one, 2);
  assert.equal(result.summary.shares, 100);
  assert.deepEqual(result.trades[2].consumedLots, [{ date: demoDays[0].date, qty: 100 }]);
});

test('送转逐批取整与总量一致，零股不可拆卖，拒绝交易不改账', () => {
  const ledger = createPortfolioLedger(5000);
  for (const i of [0, 1]) ledger.applyBuy({ qty: 100, price: 10, fee: 5, date: demoDays[i].date, dayIndex: i });
  ledger.applyCorporateAction({ date: demoDays[2].date, splitRatio: 1.125 }, { floorSplitShares: true });
  const before = ledger.snapshot();
  assert.equal(before.sellableShares, 225);
  assert.equal(before.cycle.lastLot.qty, 113);
  assert.throws(() => ledger.applySell({ qty: 10, price: 10, fee: 5 }), /零股/);
  assert.deepEqual(before, ledger.snapshot());
  assert.throws(() => assertOrderIntent({ side: 'buy', type: 'limit', qty: 25, limit: 10 }), /整手/);
  assertOrderIntent({ side: 'sell', type: 'market', qty: 125 }, 225);
  assert.deepEqual(ledger.applySell({ qty: 125, price: 10, fee: 5 }).consumedLots,
    [{ date: demoDays[0].date, qty: 112 }, { date: demoDays[1].date, qty: 13 }]);
  assert.equal(ledger.snapshot().sellableShares, 100);
  assert.equal(ledger.applySell({ qty: 100, price: 10, fee: 5 }).closed, true);
  assert.equal(ledger.snapshot().cash, 5230);
});

test('独立 CLI 进程共享留出登记，换配置重复查看被拒，留存首个结果', t => {
  const dir = temp(t);
  const cli = (...args) => spawnSync(process.execPath, ['scripts/validate-study.mjs', ...args], {
    cwd: fileURLToPath(root), encoding: 'utf8', env: { ...process.env, TRADELAB_BACKTEST_DIR: dir },
  });
  const file = 'examples/validation-demo.json';
  const setup = cli(file);
  assert.equal(setup.status, 0, setup.stderr);
  const { results, sessionId } = JSON.parse(setup.stdout);
  for (const row of results) {
    assert.deepEqual(row.windows.map(w => w.sessions), [10, 10, 5]);
    assert.equal(row.windows[0].from, plan.periods.validation.from);
    assert.equal(row.windows.at(-1).to, plan.periods.validation.to);
    assert.ok(row.windows.every(w => w.summary.capital === plan.capital));
    assert.equal(row.worstWindowReturnPct, Math.min(...row.windows.map(w => w.summary.liquidationReturnPct)));
  }
  const finish = id => cli(file, '--session', sessionId, '--final', id);
  assert.equal(cli(file, '--session', 'changed', '--final', results[0].id).status, 1);
  const first = finish(results[0].id);
  assert.equal(first.status, 0, first.stderr);
  const again = finish(results[1].id);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /重叠/);
  const log = JSON.parse(cli('--history').stdout);
  assert.deepEqual(log.filter(r => r.kind === 'completed').map(r => r.result), [JSON.parse(first.stdout)]);
  mkdirSync(path.join(dir, 'validation', 'writer.lock'));
  assert.match(cli(file).stderr, /写入锁/);
  writeFileSync(path.join(dir, 'validation', 'audit.json'), '{}');
  assert.match(cli('--history').stderr, /损坏/);
});

test('留出运行抛错也不允许重试，曾用训练区间不能改作留出', t => {
  const repo = createValidationRepository(temp(t));
  const { symbol, ...request } = structuredClone(plan);
  const data = { schema: 'BacktestInput/v1', symbol, days: structuredClone(demoDays) };
  data.days[52].b[0].v = -1;
  const open = () => createValidationSession(data, request, () => 'test-version', repo);
  const a = open();
  assert.throws(() => a.finalize(a.results[0].id), /OHLC/);
  assert.equal(repo.list().at(-1).kind, 'failed');
  assert.throws(() => open().finalize(a.results[0].id), /重叠/);
  const span = (a, b) => ({ from: demoDays[a].date, to: demoDays[b].date });
  request.windowSessions = 5;
  request.periods = { train: span(0, 4), validation: span(5, 9), holdout: span(10, 14) };
  assert.throws(() => open().finalize(a.results[0].id), /重叠/);
});

function sample(t) {
  const catalog = readInstrumentCatalog(new URL('market/config/instruments.json', root));
  const instrument = catalog.list()[0];
  const { symbol, ticker } = instrument;
  const dir = temp(t), repo = createMarketRepository({ directory: dir, catalog });
  const date = '2026-01-05';
  const payload = { symbol, source: 'BaoStock', adjustment: 'unadjusted', actions: [],
    daily: [[date, ticker, 10, 11, 9, 10, 10, 800, '1', '0']],
    intraday: demoDays[0].b.map(row => [date, row.stamp.replace(/[- :]/g, '') + '000', ticker, 10, 11, 9, 10, 100]),
    benchmark: [[date, 3600]] };
  return { repo, payload, instrument, dir, date };
}

test('损坏窗口、风险状态、重复指数均不得覆盖有效行情文件', t => {
  const { repo, payload, instrument, dir } = sample(t);
  repo.save(instrument, payload);
  const read = () => readFileSync(path.join(dir, instrument.symbol + '.json'), 'utf8');
  const healthy = read();
  for (const change of [p => p.intraday.pop(), p => { p.daily[0][9] = '1'; },
    p => p.benchmark.push(p.benchmark[0]), p => { p.intraday[0][4] = 12; }]) {
    const copy = structuredClone(payload);
    change(copy);
    assert.throws(() => repo.save(instrument, copy));
    assert.equal(read(), healthy);
  }
});

test('日线对账按日期与未复权价格比较，拒绝重复记录和口径混用', t => {
  const { repo, payload, instrument, date } = sample(t);
  const market = repo.save(instrument, payload);
  const reference = { source: 'independent', symbol: instrument.symbol, schema: 'DailyReference/v1',
    adjustment: 'unadjusted', from: date, to: date,
    rows: [{ date, open: 10, high: 11, low: 9, close: 10, volume: 800 }] };
  assert.equal(auditMarket(market).strictPass, false);
  assert.equal(auditMarket(market, reference).strictPass, true);
  assert.throws(() => auditMarket(market, { ...reference, adjustment: 'qfq' }), /口径/);
  assert.throws(() => auditMarket(market, { ...reference, rows: [...reference.rows, ...reference.rows] }), /重复/);
  reference.rows[0].close = 10.01;
  const result = auditMarket(market, reference);
  assert.equal(result.strictPass, false);
  assert.equal(result.cross.differences[0].field, 'close');
  assert.equal(market.days[0].close, 10);
});

test('先前保存回放与预留期相交时，即使更换配置也不能当作独立测试', t => {
  const repo = createValidationRepository(temp(t));
  const { symbol, ...request } = structuredClone(plan);
  const data = { schema: 'BacktestInput/v1', symbol, days: demoDays };
  repo.savedRuns = s => s === symbol ? [request.periods.holdout] : [];
  const session = createValidationSession(data, request, () => 'version', repo);
  assert.throws(() => session.finalize(session.results[0].id), /已保存回测/);
  assert.throws(() => createValidationSession(data, { ...request, windowSessions: 0 }, () => 'version', repo), /分段窗口/);
});

test('回放核对剔除预热期，价格与成交量同日差异只计一天', () => {
  const date = '2026-04-07';
  const view = replayQuality({ from: '2026-01-01', to: '2026-05-01', provenance: {
    rangeDifferences: [{ date: '2025-12-30' }, { date, low: 18.4, lower: 18.71, high: 19.25, upper: 19.25 }],
    quality: { volumeDifferences: [{ date, volume: 800, aggregate: 810 }], missingBenchmark: [] },
  } });
  assert.match(view, /1 天有差异/);
  assert.match(view, /18.40/);
  assert.match(view, /18.71/);
  assert.doesNotMatch(view, /2025-12-30/);
  assert.equal(replayQuality({}), '');
});
