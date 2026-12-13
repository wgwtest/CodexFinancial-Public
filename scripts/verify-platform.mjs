import { verifyPriceBaseline } from '../scripts/verification/price-baseline.mjs';
// 只校验 15ca1b0 人民币入口已经观测到的事实。绝不在校验时重写期望值。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { resolveBacktestInput, runBacktest } from '../application/backtest-service.mjs';
import { marketDirectory } from '../storage/paths.mjs';
import { digest } from '../shared/digest.mjs';

const root = new URL('../', import.meta.url);
const read = file => JSON.parse(fs.readFileSync(new URL(file, root), 'utf8'));
const manifest = read('market/validation/taiji-hikvision-2026-12-09.json');
const expected = read('market/validation/platform-15ca1b0.json');
const catalog = readInstrumentCatalog(new URL('market/config/instruments.json', root));
const repo = createMarketRepository({ directory: marketDirectory, catalog });
let count = 0;
for (const entry of manifest.instruments) {
  const { symbol, firstCachedSession, lastCachedSession } = entry;
  const market = repo.get(symbol);
  assert(market, symbol + ' 缺少行情');
  const covered = row => row.date >= firstCachedSession && row.date <= lastCachedSession;
  const input = resolveBacktestInput({ ...market, days: market.days.filter(covered), actions: market.actions.filter(covered) });
  assert.equal(digest(input.days), entry.inputSha256, symbol + ' 行情指纹不同');
  const { from, to } = manifest.evaluation;
  for (const row of expected.filter(item => item.symbol === symbol)) {
    const { file, capital } = row;
    const strategy = read('strategy/config/' + file);
    const result = runBacktest(input, { strategy, capital, from, to });
    if (symbol === '002368.SZ' && file === 'b7-high.json' && capital === 100000) {
      const windows = result.decisionTrace.windows;
      const at = start => windows.find(w => w.start === '2026-' + start);
      assert.equal(windows.length, 1808);
      assert.equal(result.decisionTrace.stateGraph.schema, 'StrategyStateGraph/v1');
      assert.equal(new Set(windows.map(row => row.after.node)).size, 7);
      // at 使用窗口开始时间，浮窗展示的则是窗口结束后的快照。
      const armed = at('07-31 13:00').after;
      assert.deepEqual([armed.previous, armed.node, armed.next[0].to], ['holding', 'tracking', 'exitPending']);
      assert.match(armed.reason, /14\.91.*14\.70/);
      assert.match(armed.plan, /14\.45/);
      assert.equal(armed.shares, 1400);
      assert.equal(armed.average.toFixed(2), '14.43');
      const pending = at('08-07 09:30').after;
      assert.equal(pending.node, 'exitPending');
      assert.equal(pending.shares, 1400);
      assert.match(pending.plan, /尚未提交/);
      const sold = at('08-07 10:00').after;
      assert.equal(sold.node, 'cooldown');
      assert.equal(sold.previous, 'exitPending');
      assert.equal(sold.shares, 0);
      assert.equal(sold.average, null);
      assert.equal(at('07-03 10:00').levels.add, 13.97);
      assert.equal(at('07-10 09:30').levels.target, 14.99);
      assert.equal(at('07-31 11:00').close, 14.63);
      assert.equal(at('07-31 13:00').levels.target, 14.70);
      assert.equal(at('07-31 13:00').close, 14.91);
      assert.equal(at('07-31 13:30').levels.trail, 14.45);
      assert.equal(at('08-07 10:00').levels.average.toFixed(2), '14.43');
      assert.equal(at('08-07 10:00').lastKnown, 14.17);
      assert.equal(at('08-07 10:00').levels.trail, 14.45);
      assert.equal(at('08-07 10:30').levels.average, undefined);
      assert.equal(result.priceWindows.filter(w => w.sell).length, 45);
      assert.equal(result.summary.blockedBy.daily_price_limit, 183);
      const opening = result.events.filter(e => e.stamp === '2026-07-10 09:30');
      assert.deepEqual(opening.map(e => [e.type, e.key, e.target]), [['threshold', 'arm', 14.99]]);
      const exit = result.trades.find(t => t.stamp === '2026-08-07 10:00' && t.side === 'sell');
      assert.equal(exit.reason, 'trail_exit');
      assert.equal(exit.orderType, 'market');
      assert.equal(exit.fillWindowEnd, '2026-08-07 10:30:00');
      assert.deepEqual(result.events.filter(e => e.orderId === exit.orderId).map(e => e.type),
        ['signal', 'submitted', 'filled']);
    }
    const facts = {
      symbol, file, capital, transactions: result.trades.length,
      fills: digest(result.trades.map(t => [t.side, t.stamp, t.fillWindowEnd, t.price, t.qty, t.fee, t.net, t.reason])),
      equity: digest(result.marks), cycles: digest(result.cycles), lines: digest(verifyPriceBaseline(result)),
    };
    assert.deepEqual(facts, row, [symbol, file, capital].join(' '));
    count++;
  }
  console.log(symbol, '日线范围宽于分时', input.rangeDifferences.length, '天（含预热）');
}
assert.equal(count, 16);
console.log('人民币路径工程回归通过', count, '组');
