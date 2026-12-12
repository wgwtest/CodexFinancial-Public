// API 路由适配器：解析请求并调用应用服务。
// 不写业务数据、不构造领域结果，也不直接访问文件系统。
import {
  bootstrapView, candleFrame, experimentDetail, experimentList, forecastRows, strategyReplay,
} from '../application/workspace-service.mjs';
import { strategyCatalog } from '../application/strategy-catalog.mjs';
import { runCapitalBacktest } from '../application/backtest-service.mjs';
import {
  createForecast, evaluateForecast, exportRecords, rejectPrediction,
} from '../application/forecast-service.mjs';
import { forecastContract } from '../application/forecast-domain.mjs';
import { ApplicationError } from '../application/errors.mjs';
import { readJsonObject, reply } from './http.mjs';

const localHost = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const ATTACHMENT = { 'Content-Disposition': 'attachment; filename="tradelab-trading-records.json"' };
const ROUTES = new Set([
  'GET /api/bootstrap', 'GET /api/forecasts', 'GET /api/experiments', 'GET /api/experiment',
  'GET /api/strategy-trades', 'GET /api/candles', 'GET /api/export', 'GET /api/strategies',
  'POST /api/records', 'POST /api/evaluations', 'POST /api/predict', 'POST /api/backtests',
]);

/**
 * 创建 API 处理器。
 * @param {object} ports 由组合根注入的端口
 * @param {object} ports.markets 行情仓储
 * @param {object} ports.backtests 回测结果仓储
 * @param {object} ports.personal 个人记录仓储
 * @param {object} ports.strategy 已校验的 StrategyConfig/v2
 * @param {object} [ports.strategyRepository] 策略文件仓储端口，用于枚举方案清单
 * @param {(config: object) => object} [ports.validateStrategy] 策略文件校验端口
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>} 返回是否已处理该请求
 */
export function createApiHandler({ markets, backtests, personal, strategy, strategyRepository, validateStrategy, sourceDigest }) {
  return async function handleApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    // 前端模块也位于 /api/ 之下；未知路径交给静态资源处理，不做本机校验。
    if (!ROUTES.has(route)) return false;
    if (!localHost.test(req.headers.host ?? '')) {
      throw new ApplicationError(403, '交易策略接口仅供本机界面访问');
    }
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      throw new ApplicationError(403, '仅接受本地界面的同源请求');
    }
    if (route === 'GET /api/strategies') {
      if (!strategyRepository || !validateStrategy) {
        throw new ApplicationError(503, '本服务未装配策略方案目录');
      }
      reply(res, 200, strategyCatalog({ repository: strategyRepository, validate: validateStrategy }));
      return true;
    }
    const symbol = url.searchParams.get('symbol') ?? 'DEMO';
    const market = markets.get(symbol);
    if (!market) {
      throw new ApplicationError(404, '此证券尚无本机行情缓存。请先运行 npm run market:sync。');
    }
    const context = { market, markets, backtests, strategy, sourceDigest };
    const events = () => personal.eventsFor(symbol);
    const query = url.searchParams;

    switch (route) {
      case 'GET /api/bootstrap':
        reply(res, 200, bootstrapView(context));
        return true;
      case 'GET /api/forecasts':
        reply(res, 200, forecastRows({ events: events(), market, query }));
        return true;
      case 'GET /api/experiments':
        reply(res, 200, experimentList({ events: events(), market }));
        return true;
      case 'GET /api/experiment':
        reply(res, 200, experimentDetail({ events: events(), market, query }));
        return true;
      case 'GET /api/strategy-trades':
        reply(res, 200, strategyReplay({ ...context, run: query.get('run') }));
        return true;
      case 'GET /api/candles':
        reply(res, 200, candleFrame({ ...context, query }));
        return true;
      case 'GET /api/export':
        reply(res, 200, exportRecords(personal, symbol, forecastContract), ATTACHMENT);
        return true;
      case 'POST /api/backtests': {
        const command = await readJsonObject(req);
        reply(res, 201, runCapitalBacktest({ market, backtests, strategyRepository, sourceDigest, command }));
        return true;
      }
      case 'POST /api/predict':
        rejectPrediction();
        return true;
      case 'POST /api/records':
      case 'POST /api/evaluations': {
        const body = await readJsonObject(req);
        const saved = url.pathname === '/api/records'
          ? createForecast(personal, body, symbol)
          : evaluateForecast(personal, body, symbol);
        reply(res, 201, saved);
        return true;
      }
      default:
        return false;
    }
  };
}
