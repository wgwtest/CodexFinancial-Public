// 研究台应用服务：装配前端所需的引导数据、K线、成交回放与预测台账 DTO。
// 只依赖端口（行情仓储、回测仓储、个人记录仓储）与领域模块，不访问文件系统或 HTTP。
import { experimentCatalog, experimentView } from './experiment-service.mjs';
import { forecastContract, methods, readRecords, schedule, summary } from './forecast-domain.mjs';
import { demoReplay } from './demo-service.mjs';
import { replayPriceWindows } from './backtest-service.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { invalidInput, notFound } from './errors.mjs';

const TIMEFRAMES = ['1d', '1h', '30m'];
const DATASETS = ['replay', 'records'];

/** 引导数据：当前证券、可用证券、策略回放清单与记录合同。 */
export function bootstrapView({ market, markets, backtests, strategy }) {
  const demos = market.synthetic
    ? demoReplay(market, strategy).books.map(book => ({
      id: book.id, strategy: strategy.id, version: strategy.version, capital: book.capital,
      from: market.firstDate, to: market.snapshotDate, source: demoReplay(market, strategy).source,
    }))
    : [];
  const strategyRuns = [...demos, ...backtests.list(market.symbol)];
  return {
    symbol: market.symbol, name: market.name, firstDate: market.firstDate, snapshotDate: market.snapshotDate,
    quote: market.quote, synthetic: market.synthetic, strategyReplay: strategyRuns.length > 0,
    strategyRuns, instruments: markets.list(), timezone: 'Asia/Shanghai',
    methods, contract: forecastContract, schedule,
  };
}

/** 试验目录。 */
export function experimentList({ events, market }) {
  return { experiments: experimentCatalog(events, market) };
}

/** 单个试验视图。 */
export function experimentDetail({ events, market, query }) {
  return experimentView(events, market, {
    experiment: query.get('experiment') ?? 'five-hour',
    method: query.get('method') ?? undefined,
    from: query.get('from') ?? market.firstDate,
    to: query.get('to') ?? market.snapshotDate,
    matched: query.get('matched') !== '0',
  });
}

/** 预测台账：按数据集、日期与方法筛选。 */
export function forecastRows({ events, market, query }) {
  const dataset = query.get('dataset') ?? 'replay';
  if (!DATASETS.includes(dataset)) throw invalidInput('未知数据集');
  let rows = dataset === 'records' ? readRecords(events) : experimentView([], market).rows;
  const date = query.get('date'), method = query.get('method');
  if (date) rows = rows.filter(row => row.origin.startsWith(date));
  if (method) rows = rows.filter(row => row.method === method);
  return { rows, summary: summary(rows) };
}

/** 成交回放：合成行情返回预置回放，否则读取已保存结果。 */
export function strategyReplay({ market, backtests, strategy, run, sourceDigest }) {
  if (market.synthetic) {
    const demo = demoReplay(market, strategy);
    if (!run || demo.books.some(book => book.id === run)) return demo;
  }
  const stored = run ? backtests.get(run, market.symbol) : null;
  if (!stored) throw notFound('该证券未加载此策略回放。');
  const comparisons = stored.meta.comparisonKey
    ? backtests.list(market.symbol).filter(other => other.id !== run && other.comparisonKey === stored.meta.comparisonKey)
    : [];
  return { ...stored.meta, books: [stored.book], comparisons, priceWindows: replayPriceWindows(stored, market, sourceDigest) };
}

/** K线：指定回放时读取其行情快照，否则读取当前行情快照。 */
export function candleFrame({ market, backtests, strategy, query }) {
  const frame = query.get('timeframe') ?? '1h';
  const until = query.get('until') ?? market.snapshotDate;
  const from = query.get('from');
  if (!TIMEFRAMES.includes(frame) || !validDate(until) || (from && (!validDate(from) || from > until))) {
    throw invalidInput('无效K线周期或日期');
  }
  const run = query.get('run');
  if (run && !(market.synthetic && demoReplay(market, strategy).books.some(book => book.id === run))) {
    const snapshot = backtests.candles(run, market.symbol, frame);
    if (!snapshot) throw notFound('该策略的行情快照不可用。');
    return snapshot;
  }
  return market.candles(frame, from, until);
}
