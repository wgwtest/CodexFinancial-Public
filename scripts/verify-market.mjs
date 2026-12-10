import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { toBacktestInput } from '../market/adapters/backtest-input.mjs';
import { digest } from '../shared/digest.mjs';
import { marketDirectory } from '../storage/paths.mjs';

const defaultManifest = new URL('../market/validation/taiji-hikvision-2026-12-09.json', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(process.argv[2] ?? defaultManifest, 'utf8'));
assert.equal(manifest.schema, 'MarketValidationManifest/v1');
assert.equal(manifest.source, 'BaoStock');
assert.equal(manifest.adjustment, 'unadjusted');

const catalog = readInstrumentCatalog(new URL('../market/config/instruments.json', import.meta.url));
const repository = createMarketRepository({ directory: marketDirectory, catalog });

let failures = 0;
for (const entry of manifest.instruments) {
  try {
    const market = repository.get(entry.symbol);
    assert(market, '缺少行情缓存，请先按清单同步');
    const inRange = day => day.date >= entry.firstCachedSession && day.date <= entry.lastCachedSession;
    const days = market.days.filter(inRange);
    const input = toBacktestInput({ ...market, days, actions: market.actions?.filter(inRange) });
    assert.equal(input.days.length, entry.cachedSessions, '日线交易日数不同');
    assert.equal(input.days.reduce((sum, day) => sum + day.b.length, 0), entry.cachedBars30m, '30分钟K线数不同');
    assert.equal(digest(input.days), entry.inputSha256, '回测输入指纹不同，行情源可能修订了历史数据');
    console.log(entry.symbol + ' ' + entry.name + '，' + input.days.length + ' 个交易日，指纹一致');
  } catch (error) {
    failures++;
    console.error(entry.symbol + ' 验证失败：' + error.message);
  }
}
if (failures) process.exitCode = 1;
