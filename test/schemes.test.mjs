// 方案目录测试：策略文件枚举与校验清单、撮合口径与下单时点分离、方案清单接口。
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { resolveBacktestInput, runBacktestReport, saveBacktestResult } from '../application/backtest-service.mjs';
import { strategyCatalog } from '../application/strategy-catalog.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';
import { schemesPage } from '../public/views/schemes.mjs';

const ROOT = new URL('../', import.meta.url);
const baseline = validateStrategy(
  createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT)).read());

function windowVariant() {
  const variant = structuredClone(baseline);
  variant.id = 'B7-High-Window';
  variant.version = '2';
  variant.execution.delay = 2;
  return variant;
}

test('方案目录枚举策略文件、标注当前加载项并保留无效配置的原因', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'tradelab-schemes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const active = path.join(directory, 'a-baseline.json');
  const candidate = path.join(directory, 'b-window.json');
  const unknown = path.join(directory, 'c-unknown.json');
  const broken = path.join(directory, 'd-broken.json');
  const invalid = structuredClone(baseline);
  invalid.id = 'B7-High-Unknown';
  invalid.rules.betaMaxHlod = 1;
  await writeFile(active, JSON.stringify(baseline));
  await writeFile(candidate, JSON.stringify(windowVariant()));
  await writeFile(unknown, JSON.stringify(invalid));
  await writeFile(broken, '{ not json');
  await writeFile(path.join(directory, 'README.md'), '# 说明');

  const repository = createStrategyRepository(active);
  assert.equal(repository.defaultName, 'a-baseline.json');
  const catalog = strategyCatalog({ repository, validate: validateStrategy });
  assert.equal(catalog.active, 'a-baseline.json');
  // 非 JSON 文件不进清单；解析失败的文件保留在清单中并附带原因。
  assert.deepEqual(catalog.strategies.map(scheme => scheme.file),
    ['a-baseline.json', 'b-window.json', 'c-unknown.json', 'd-broken.json']);

  const [first, second, third, fourth] = catalog.strategies;
  assert.deepEqual([first.active, first.valid, first.id, first.version, first.ruleSet],
    [true, true, 'B7-High', '1', 'ladder']);
  assert.deepEqual(first.profiles, [{ id: '32', capital: 78784 }, { id: '64', capital: 157568 }]);
  assert.deepEqual([second.active, second.valid, second.id, second.version],
    [false, true, 'B7-High-Window', '2']);
  // 校验失败但可解析的策略文件保留标识，便于界面指出是哪一条方案。
  assert.equal(third.valid, false);
  assert.equal(third.id, 'B7-High-Unknown');
  assert.match(third.error, /rules 中有未知参数 betaMaxHlod/);
  assert.deepEqual([fourth.valid, fourth.id, fourth.profiles], [false, null, []]);
  assert.ok(fourth.error);
});

test('下单时点属于策略选择：不同 delay 同口径，不同费用参数不同口径', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'tradelab-caliber-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repository = createBacktestRepository(directory);
  const sourceDigest = createSourceDigest(ROOT);
  const input = resolveBacktestInput(demoMarket);
  const save = strategy => saveBacktestResult(repository, {
    ...runBacktestReport(input, {
      strategy, profileId: '32', symbol: demoMarket.symbol, source: demoMarket.quote.source, sourceDigest,
    }),
    market: demoMarket,
  });

  const a = save(baseline);
  const w = save(windowVariant());
  // 结果标识仍覆盖完整配置，只有比较键忽略下单时点。
  assert.notEqual(a.id, w.id);
  assert.equal(a.comparisonKey, w.comparisonKey);
  assert.deepEqual(a.timing, { delay: 1 });
  assert.deepEqual(w.timing, { delay: 2 });

  const fees = windowVariant();
  fees.execution.commissionMin = 8;
  const f = save(fees);
  assert.notEqual(w.comparisonKey, f.comparisonKey);
  assert.deepEqual(f.timing, { delay: 2 });
});

test('方案清单接口读取策略文件目录，不依赖行情', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'tradelab-schemes-api-'));
  const server = createServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  // 未知证券也返回清单：方案目录不经过行情解析。
  const response = await fetch(url + '/api/strategies?symbol=999999.XX');
  assert.equal(response.status, 200);
  const catalog = await response.json();
  assert.equal(catalog.active, 'b7-high.json');
  assert.deepEqual(catalog.strategies.map(scheme => scheme.file),
    ['b7-high-tuned-a.json', 'b7-high-tuned-b.json', 'b7-high-window.json', 'b7-high.json']);
  assert.ok(catalog.strategies.every(scheme => scheme.valid));
  assert.deepEqual(catalog.strategies.filter(scheme => scheme.active).map(scheme => scheme.id), ['B7-High']);
  assert.deepEqual(Object.keys(catalog.strategies[0]),
    ['file', 'active', 'id', 'version', 'ruleSet', 'profiles', 'valid', 'error']);
});

test('方案页只读渲染：标注当前加载项、列出回放并给出切换入口', () => {
  const scheme = (file, id, active) => ({
    file, active, id, version: '2', ruleSet: 'ladder',
    profiles: [{ id: '32', capital: 78784 }], valid: true, error: null,
  });
  const state = {
    boot: {
      strategyRuns: [{
        id: 'run-1', strategy: 'B7-High-Window', version: '2', profile: '32',
        from: '2025-01-02', to: '2025-12-31', timing: { delay: 2 },
        metrics: { net: 67256, capital: 78784, maxDDPct: 4.78, maxDeployed: 30000 },
      }],
    },
    schemes: {
      active: 'b7-high.json',
      strategies: [scheme('b7-high.json', 'B7-High', true), scheme('b7-high-window.json', 'B7-High-Window', false)],
    },
  };
  const html = schemesPage(state);
  assert.match(html, /共 2 个策略文件，当前加载 b7-high\.json。/);
  assert.match(html, /不提供「设为默认」/);
  assert.match(html, /<span class="badge record">当前加载<\/span>/);
  assert.match(html, /<span class="badge planned">候选<\/span>/);
  // 回放条目带切换入口，并标出下单时点与扣费口径。
  assert.match(html, /data-run="run-1"/);
  assert.match(html, /下单时点 \+2/);
  assert.match(html, /扣费收益 \+85\.37%/);
  assert.match(html, /当前证券没有该方案的已保存回放。/);

  const escaped = schemesPage({
    boot: { strategyRuns: [] },
    schemes: { active: 'x.json', strategies: [{ ...scheme('x.json', '<script>', true), valid: false, error: '<b>坏了</b>' }] },
  });
  assert.equal(escaped.includes('<script>'), false);
  assert.match(escaped, /&lt;script&gt;/);
  assert.match(escaped, /1 个校验未通过/);

  assert.match(schemesPage({ boot: { strategyRuns: [] }, schemes: null }), /正在读取方案目录/);
  assert.match(schemesPage({ boot: { strategyRuns: [] }, schemes: { error: '本服务未装配策略方案目录' } }),
    /方案目录不可用：本服务未装配策略方案目录/);
});
