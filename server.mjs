// 组合根：装配目录、仓储、策略文件与 HTTP 适配器。
// 只有这里读取环境变量、文件路径和外部依赖；应用服务与领域核心都不感知运行环境。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.mjs';
import { createApiHandler } from './server/routes.mjs';
import { createAssetHandler } from './server/assets.mjs';
import { readInstrumentCatalog } from './market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from './market/adapters/file-market-repository.mjs';
import { demoMarket } from './market/adapters/synthetic-market.mjs';
import { createBacktestRepository } from './storage/backtest-repository.mjs';
import { createPersonalRepository } from './storage/personal-repository.mjs';
import { createStrategyRepository } from './storage/strategy-repository.mjs';
import { createSourceDigest } from './storage/source-digest.mjs';
import {
  backtestDirectory, marketDirectory, openBacktestDirectory, openPersonalStore, personalDirectory,
} from './storage/paths.mjs';
import { strategyProfile } from './strategy/profile.mjs';
import { validateStrategy } from './strategy/backtest.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

/** 前端静态文件清单：只暴露白名单内的入口与资源。 */
const ASSETS = [
  'app.mjs', 'styles.css', 'chart-first.css', 'strategy-state.css', 'favicon.svg',
  'api/client.mjs', 'state/app-store.mjs', 'state/format.mjs', 'state/window-time.mjs', 'state/sell-plan.mjs', 'charts/exit-tags.mjs',
  'views/strategy-state.mjs', 'views/decision-flow.mjs', 'controllers/state-selection.mjs', 'controllers/panel-position.mjs', 'charts/state-marker.mjs',
  'views/decision-details.mjs', 'views/replay-quality.mjs', 'views/shell.mjs', 'views/overview.mjs', 'views/ledger.mjs', 'views/methods.mjs', 'views/dialogs.mjs',
  'views/schemes.mjs', 'views/strategy-profile.mjs', 'views/forecast-scores.mjs', 'controllers/workspace.mjs', 'controllers/backtest.mjs',
  'charts/market-chart.mjs', 'charts/market-comparison.mjs', 'charts/trade-overlay.mjs', 'charts/order-prices.mjs',
];

/**
 * 创建研究台服务器。
 * @param {object} [options]
 * @param {string} [options.marketDir] 行情缓存目录
 * @param {string} [options.backtestDir] 回测结果目录
 * @param {string} [options.dataDir] 个人记录目录
 * @param {string|URL} [options.strategyFile] 策略文件
 */
export function createServer({
  marketDir = marketDirectory,
  backtestDir = backtestDirectory,
  dataDir = personalDirectory,
  strategyFile = new URL('./strategy/config/b7-high.json', import.meta.url),
} = {}) {
  const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', import.meta.url));
  const markets = createMarketRepository({ directory: marketDir, catalog, synthetic: demoMarket });
  const backtests = createBacktestRepository(openBacktestDirectory(backtestDir, marketDir, dataDir));
  const personal = createPersonalRepository(openPersonalStore(dataDir, marketDir));
  const strategyRepository = createStrategyRepository(strategyFile);
  const selected = strategyRepository.list().find(item => item.file === strategyRepository.defaultName);
  // 无可用默认插件时保留独立回放及其他策略。校验错误由方案目录逐条呈现。
  let strategy = null;
  if (selected?.config) {
    try { strategy = validateStrategy(selected.config); }
    catch (error) { console.warn('默认策略不可用', error.message); }
  }

  return createApp({
    handleApi: createApiHandler({
      markets, backtests, personal, strategy, strategyRepository, validateStrategy, describeStrategy: strategyProfile,
      sourceDigest: createSourceDigest(new URL('./', import.meta.url)),
    }),
    handleAsset: createAssetHandler({
      publicDirectory: path.join(ROOT, 'public'),
      vendorFile: path.join(ROOT, 'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs'),
      files: ASSETS,
    }),
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8787);
  createServer().listen(port, '127.0.0.1', () =>
    console.log(`TradeLab 短期交易策略工具 http://127.0.0.1:${port} · 仅本机 · Ctrl+C停止`));
}
