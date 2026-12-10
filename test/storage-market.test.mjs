import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { instruments } from '../lib/market.mjs';
import { openPersonalStore } from '../lib/storage.mjs';

test('行情文件和个人记录分开，人工记录按证券隔离', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'codexfinancial-separation-'));
  const dataDir = path.join(base, 'personal');
  const marketDir = path.join(base, 'market');
  await mkdir(marketDir);
  for (const [i, { symbol, ticker }] of instruments.entries()) {
    const dates = ['2026-01-05', '2026-01-06'];
    const price = 10 + i;
    const snapshot = {
      symbol, source: 'BaoStock', adjustment: 'unadjusted',
      daily: dates.map(date => [date, ticker, price, price + .5, price - .5, price, price, 1000, '1']),
      intraday: dates.flatMap(date => ['1000', '1030', '1100', '1130', '1330', '1400', '1430', '1500'].map(time =>
        [date, date.replaceAll('-', '') + time + '00000', ticker, price, price + .5, price - .5, price, 100])),
      benchmark: dates.map(date => [date, 3600]),
    };
    await writeFile(path.join(marketDir, symbol + '.json'), JSON.stringify(snapshot));
  }
  const app = createServer({ dataDir, marketDir });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(base, { recursive: true, force: true });
  });
  const root = 'http://127.0.0.1:' + app.address().port;
  const market = 'symbol=002368.SZ';
  const other = 'symbol=002415.SZ';
  const bootstrap = await (await fetch(root + '/api/bootstrap?' + market)).json();
  assert.equal(bootstrap.synthetic, false);
  assert.equal(bootstrap.snapshotDate, '2026-01-06');
  assert.equal(bootstrap.quote.price, 10);
  const snapshot = await (await fetch(root + '/api/candles?timeframe=1d&' + other)).json();
  assert.equal(snapshot.rows[0].close, 11);
  assert.equal(snapshot.benchmark.rows[0].value, 3600);
  assert.equal(snapshot.sector, null);
  const forecasts = await (await fetch(root + '/api/experiment?' + market)).json();
  assert.equal(forecasts.rows.length, 4);
  assert.equal(forecasts.rows[0].source, 'BaoStock 历史行情');
  assert.equal((await fetch(root + '/api/strategy-trades?' + market)).status, 404);

  const original = await readFile(path.join(marketDir, '002368.SZ.json'), 'utf8');
  const created = await fetch(root + '/api/records?' + market, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'manual', origin: '2000-01-03 09:30', target: '2000-01-03 10:30',
      baseline: 10, direction: 1, source: 'test', basis: '本机测试记录' }),
  });
  assert.equal(created.status, 201);
  const store = await readFile(path.join(dataDir, 'records.jsonl'), 'utf8');
  assert.equal(JSON.parse(store).symbol, '002368.SZ');
  assert.equal(await readFile(path.join(marketDir, '002368.SZ.json'), 'utf8'), original);
  assert.equal((await (await fetch(root + '/api/export?' + other)).json()).events.length, 0);
  assert.equal((await (await fetch(root + '/api/export?' + market)).json()).events.length, 1);
  assert.equal((await fetch(root + '/records.jsonl')).status, 404);
});

test('个人目录与行情缓存和仓库隔离，旧记录迁移不覆盖已有记录', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'codexfinancial-private-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const legacy = path.join(base, 'legacy.jsonl');
  const personal = path.join(base, 'personal');
  const market = path.join(base, 'market');
  const checkout = path.join(base, 'checkout');
  await mkdir(path.join(checkout, '.git'), { recursive: true });
  await writeFile(legacy, 'old');
  assert.throws(() => openPersonalStore(path.join(checkout, 'account'), market), /Git/);
  assert.throws(() => openPersonalStore(path.join(market, 'account'), market), /分别存放/);
  const dest = openPersonalStore(personal, market, legacy);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'old');
  await writeFile(dest, 'new');
  openPersonalStore(personal, market, legacy);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'new');
});
