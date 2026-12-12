// 架构验证测试：对应设计说明的 VER-03、VER-04、VER-07 与 VER-09。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPortfolioLedger } from '../strategy/core/portfolio-ledger.mjs';
import { assertExecution } from '../strategy/contracts/execution.mjs';
import { assertRuleSet } from '../strategy/contracts/rule-set.mjs';
import { conservativeExecution } from '../strategy/execution/conservative-execution.mjs';
import { ruleSets } from '../strategy/rules/registry.mjs';
import { resolveBacktestInput, runBacktest } from '../application/backtest-service.mjs';
import { bootstrapView } from '../application/workspace-service.mjs';
import { createApiHandler } from '../server/routes.mjs';
import { createInstrumentCatalog } from '../market/contracts/instrument-catalog.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { demoDays } from '../market/adapters/synthetic-market.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { createPersonalRepository } from '../storage/personal-repository.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';

const ROOT = new URL('../', import.meta.url);

test('VER-03 账本在买入、分红、拆股、部分卖出与清仓后保持不变量', () => {
  const ledger = createPortfolioLedger(100000);
  assert.deepEqual(ledger.snapshot(), {
    sellableShares: 0, lockedShares: 0,
    capital: 100000, cash: 100000, shares: 0, cost: 0, realized: 0, fees: 0, priceSum: 0,
    lastBuy: null, lastBuyDate: null, lastBuyDay: -Infinity, lastExitDay: -Infinity,
    accountPeak: 100000, accountGateLevel: 100000, cycle: null,
  });

  const buy = ledger.applyBuy({ qty: 1000, price: 10, fee: 5, dayIndex: 0, date: '2026-01-05', branch: 'ladder' });
  assert.deepEqual(buy, { debit: 10005, cycleOpened: true });
  let snap = ledger.snapshot();
  assert.equal(snap.cash, 100000 - 10005);
  assert.equal(snap.shares, 1000);
  assert.equal(snap.cost, 10005);
  assert.equal(snap.fees, 5);

  // 分红同时增加现金并降低持仓成本，股数不变。
  const dividend = ledger.applyCorporateAction({ date: '2026-01-06', dividend: .5 }, { dividendRetention: 1 });
  assert.equal(dividend.length, 1);
  snap = ledger.snapshot();
  assert.equal(snap.cash, 100000 - 10005 + 500);
  assert.equal(snap.cost, 10005 - 500);
  assert.equal(snap.shares, 1000);

  // 拆股只改变股数，不改变现金。
  const cashBeforeSplit = snap.cash;
  ledger.applyCorporateAction({ date: '2026-01-07', splitRatio: 2 }, { floorSplitShares: false });
  snap = ledger.snapshot();
  assert.equal(snap.shares, 2000);
  assert.equal(snap.cash, cashBeforeSplit);

  // 部分卖出按比例结转成本。
  const partial = ledger.applySell({ qty: 1000, price: 6, fee: 5 });
  assert.equal(partial.closed, false);
  assert.equal(partial.clip, false);
  snap = ledger.snapshot();
  assert.equal(snap.shares, 1000);
  assert.equal(snap.cash, cashBeforeSplit + 6000 - 5);
  assert.equal(snap.realized, partial.net);
  assert.equal(snap.fees, 10);

  // 清仓后成本归零，周期记录可关闭。
  const last = ledger.applySell({ qty: 1000, price: 6, fee: 5 });
  assert.equal(last.closed, true);
  snap = ledger.snapshot();
  assert.equal(snap.shares, 0);
  assert.equal(snap.cost, 0);
  assert.equal(snap.cash, cashBeforeSplit + 12000 - 10);
  ledger.closeCycle({ entryDate: '2026-01-05', exitDate: '2026-01-08', heldDays: 3, reason: 'time_exit' });
  assert.equal(ledger.snapshot().cycle, null);
  const facts = ledger.facts();
  assert.equal(facts.cycles.length, 1);
  assert.equal(facts.cycles[0].net, partial.net + last.net);
  assert.ok(facts.minCash >= 0);
});

test('VER-03 规则只能拿到只读快照，修改快照不影响账本', () => {
  const ledger = createPortfolioLedger(50000);
  ledger.applyBuy({ qty: 100, price: 20, fee: 5, dayIndex: 0, date: '2026-01-05', branch: 'ladder' });
  const first = ledger.snapshot();
  first.cash = -1;
  first.shares = 999999;
  assert.notEqual(ledger.snapshot(), first);
  assert.equal(ledger.snapshot().shares, 100);
  assert.equal(ledger.snapshot().cash, 50000 - 2005);
});

test('VER-04 撮合适配器只返回成交或拒绝，不修改账本', () => {
  assertExecution(conservativeExecution);
  for (const entry of Object.values(ruleSets)) assertRuleSet(entry.ruleSet);

  const config = {
    ...conservativeExecution.defaults,
    slip: .01, penetration: .01, commissionMin: 5, commissionRate: .0003,
    roundFees: true, strictFill: true, betaPriceCage: false, fixedExitFill: true,
  };
  const day = { date: '2026-01-05', reference: 10, policy: { lower: 9, upper: 11 }, noTrade: false };
  const bars = [{ stamp: '2026-01-05 10:00:00', o: 10, h: 10.2, l: 9.9, c: 10.1, v: 1000000 }];
  const market = { bars, day };

  const ledger = createPortfolioLedger(100000);
  ledger.applyBuy({ qty: 100, price: 10, fee: 5, dayIndex: 0, date: '2026-01-05', branch: 'ladder' });
  const before = ledger.snapshot();

  const intent = { side: 'buy', type: 'limit', qty: 100, limit: 10.5 };
  assert.equal(conservativeExecution.accepts(intent, market, config), true);
  const fill = conservativeExecution.tryFill(intent, market, config);
  assert.equal(fill.side, 'buy');
  assert.equal(fill.qty, 100);
  assert.equal(fill.price, 10.01);
  assert.equal(fill.fillType, 'opening');
  assert.equal(fill.bar, bars[0]);

  // 超出参与率上限的意图必须被拒绝。
  const tooLarge = { side: 'buy', type: 'limit', qty: 100000, limit: 10.5 };
  assert.equal(conservativeExecution.tryFill(tooLarge, market, config), null);

  assert.deepEqual(ledger.snapshot(), before);
  assert.equal(typeof conservativeExecution.describe().id, 'string');
});

test('VER-07 目录配置新增证券时，同步、HTTP 与回测核心都无需修改', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'tradelab-catalog-'));
  const marketDir = path.join(base, 'market');
  await mkdir(marketDir);
  t.after(() => rm(base, { recursive: true, force: true }));

  const catalog = createInstrumentCatalog({
    schema: 'InstrumentCatalog/v1',
    benchmark: { symbol: '000001.SH', name: '上证指数', ticker: 'sh.000001' },
    instruments: [
      { symbol: '002368.SZ', name: '太极股份', ticker: 'sz.002368' },
      { symbol: '002415.SZ', name: '海康威视', ticker: 'sz.002415' },
      { symbol: '600519.SH', name: '新增示例', ticker: 'sh.600519' },
    ],
  });
  const third = catalog.get('600519.SH');
  await writeFile(path.join(marketDir, third.symbol + '.json'), JSON.stringify({
    symbol: third.symbol, source: 'BaoStock', adjustment: 'unadjusted', actions: [],
    daily: demoDays.map((day, i) => [day.date, third.ticker, day.open,
      Math.max(...day.b.map(bar => bar.h)), Math.min(...day.b.map(bar => bar.l)), day.close,
      demoDays[i - 1]?.close ?? day.open, day.b.reduce((sum, bar) => sum + bar.v, 0), '1']),
    intraday: demoDays.flatMap(day => day.b.map(bar => [day.date,
      bar.stamp.replace(/[ :-]/g, '') + '000', third.ticker, bar.o, bar.h, bar.l, bar.c, bar.v])),
    benchmark: demoDays.map((day, i) => [day.date, 3600 + i * 2]),
  }));

  const markets = createMarketRepository({ directory: marketDir, catalog });
  assert.deepEqual(markets.list().map(entry => entry.symbol),
    ['002368.SZ', '002415.SZ', '600519.SH']);
  const market = markets.get(third.symbol);
  assert.equal(market.name, '新增示例');

  // 回测核心不需要改动即可接受新证券。
  const strategy = validateStrategy(
    createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());
  const input = resolveBacktestInput(market);
  const backtest = runBacktest(input, { strategy, capital: 78784, from: input.days[15].date });
  assert.equal(backtest.summary.capital, 78784);
  assert.ok(backtest.trades.length > 0);

  // HTTP 适配器同样不需要改动。
  const handleApi = createApiHandler({
    markets,
    backtests: createBacktestRepository(path.join(base, 'backtests')),
    personal: createPersonalRepository(path.join(base, 'records.jsonl')),
    strategy,
  });
  const captured = {};
  const res = {
    setHeader() {},
    writeHead(status, headers) { captured.status = status; captured.headers = headers; },
    end(text) { captured.body = JSON.parse(text); },
  };
  const handled = await handleApi(
    { method: 'GET', headers: { host: '127.0.0.1:8787' } },
    res,
    new URL('http://127.0.0.1:8787/api/bootstrap?symbol=600519.SH'));
  assert.equal(handled, true);
  assert.equal(captured.status, 200);
  assert.equal(captured.body.symbol, '600519.SH');
  assert.equal(captured.body.name, '新增示例');
  assert.equal(bootstrapView({ market, markets, backtests: { list: () => [] }, strategy }).name, '新增示例');
});

test('VER-09 路由不直接写入业务数据，依赖方向检查通过', () => {
  const script = fileURLToPath(new URL('../scripts/check-dependencies.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  assert.match(output, /依赖检查通过/);
});
