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
      equity: digest(result.marks), cycles: digest(result.cycles), lines: digest(result.priceWindows),
    };
    assert.deepEqual(facts, row, [symbol, file, capital].join(' '));
    count++;
  }
  console.log(symbol, '日线范围宽于分时', input.rangeDifferences.length, '天（含预热）');
}
assert.equal(count, 16);
console.log('人民币路径工程回归通过', count, '组');
