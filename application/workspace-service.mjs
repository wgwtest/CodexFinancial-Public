import { ruleSets } from '../strategy/rules/registry.mjs';
// 研究台应用服务：装配前端所需的引导数据、K线、成交回放与预测台账 DTO。
// 只依赖端口（行情仓储、回测仓储、个人记录仓储）与领域模块，不访问文件系统或 HTTP。
import { experimentCatalog, experimentView } from './experiment-service.mjs';
import { forecastContract, methods, readRecords, schedule, summary } from './forecast-domain.mjs';
import { demoReplay } from './demo-service.mjs';
import { BACKTEST_REPLAY_DTO_SCHEMA, mapBacktestReplay } from './mappers/backtest-replay.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { invalidInput, notFound } from './errors.mjs';

const TIMEFRAMES = ['1d', '1h', '30m'];
const DATASETS = ['replay', 'records'];

/** 引导数据：当前证券、可用证券、策略回放清单与记录合同。 */
export function bootstrapView({ market, markets, backtests, strategy }) {
  const replay = market.synthetic && strategy ? demoReplay(market, strategy) : null;
  const demos = replay
    ? replay.books.map(book => ({
      id: book.id, strategy: strategy.id, version: strategy.version, metrics: { capital: book.capital }, demo: true,
      from: market.firstDate, to: market.snapshotDate, source: replay.source,
    }))
    : [];
  const strategyRuns = [...backtests.list(market.symbol), ...demos];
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
    experiment: query.experiment ?? 'five-hour',
    method: query.method ?? undefined,
    from: query.from ?? market.firstDate,
    to: query.to ?? market.snapshotDate,
    matched: query.matched !== '0',
  });
}

/** 预测台账：按数据集、日期与方法筛选。 */
export function forecastRows({ events, market, query }) {
  const dataset = query.dataset ?? 'replay';
  if (!DATASETS.includes(dataset)) throw invalidInput('未知数据集');
  let rows = dataset === 'records' ? readRecords(events) : experimentView([], market).rows;
  const date = query.date, method = query.method;
  if (date) rows = rows.filter(row => row.origin.startsWith(date));
  if (method) rows = rows.filter(row => row.method === method);
  return { rows, summary: summary(rows) };
}

/** 成交回放：合成行情返回预置回放，否则读取已保存结果。 */
export function strategyReplay({ symbol, backtests, run }) {
  const stored = run ? backtests.get(run, symbol) : null;
  if (!stored) throw notFound('该证券未加载此策略回放。');
  const comparisons = stored.meta.comparisonKey
    ? backtests.list(symbol).filter(other => other.id !== run && other.comparisonKey === stored.meta.comparisonKey)
    : [];
  return {
    schema: BACKTEST_REPLAY_DTO_SCHEMA, ...stored.meta,
    books: [mapBacktestReplay(run, stored.facts)], comparisons,
    decisionTrace: stored.facts.decisionTrace, priceWindows: stored.facts.priceWindows, events: stored.facts.events, config: stored.config,
    workflow: ruleSets[stored.facts.summary?.ruleSet]?.workflow?.(stored),
    provenance: stored.provenance,
  };
}

/** K线：指定回放时读取其行情快照，否则读取当前行情快照。 */
export function candleFrame({ market, symbol, backtests, query }) {
  const frame = query.timeframe ?? '1h';
  const until = query.until ?? market?.snapshotDate;
  const from = query.from;
  if (!TIMEFRAMES.includes(frame) || (until && !validDate(until)) || (from && (!validDate(from) || (until && from > until)))) {
    throw invalidInput('无效K线周期或日期');
  }
  const run = query.run;
  if (run && run !== 'demo') {
    const snapshot = backtests.candles(run, symbol, frame);
    if (!snapshot) throw notFound('该策略的行情快照不可用。');
    return snapshot;
  }
  return market.candles(frame, from, until);
}

// 查询用例按需读取仓储，已冻结的回放不要求当前行情或策略仍可用。
export function readWorkspace({ markets, backtests, personal, strategy, symbol, query, view }) {
  const run = query.run;
  if (run && run !== 'demo') {
    if (view === 'replay') return strategyReplay({ symbol, backtests, run });
    if (view === 'candles') return candleFrame({ symbol, backtests, query });
  }
  if (view === 'bootstrap' && markets.available && !markets.available(symbol)) {
    const runs = backtests.list(symbol);
    const selected = run ? runs.find(row => row.id === run) : runs[0];
    if (selected) {
      const chart = backtests.candles(selected.id, symbol, '1d');
      if (!chart) throw notFound('回测行情快照校验失败');
      const latest = chart.rows.at(-1);
      const previous = chart.rows.at(-2)?.close;
      const instruments = markets.list();
      const name = instruments.find(item => item.symbol === symbol)?.name ?? symbol;
      return {
        symbol, name, firstDate: selected.from, snapshotDate: selected.to,
        quote: { price: latest.close, change: previous ? (latest.close / previous - 1) * 100 : null,
          asOf: latest.time, source: selected.source, live: false },
        synthetic: false, strategyReplay: true, strategyRuns: runs, instruments,
        archiveOnly: true, timezone: 'Asia/Shanghai', methods, contract: forecastContract, schedule,
      };
    }
  }
  const market = requireMarket(markets, symbol);
  switch (view) {
    case 'bootstrap': return bootstrapView({ market, markets, backtests, strategy });
    case 'replay':
      if (!strategy || !market.synthetic) throw notFound('请指定回放编号');
      return demoReplay(market, strategy);
    case 'candles': return candleFrame({ market, symbol, backtests, query });
    case 'forecasts': return forecastRows({ market, events: personal.eventsFor(symbol), query });
    case 'experiments': return experimentList({ market, events: personal.eventsFor(symbol) });
    case 'experiment': return experimentDetail({ market, events: personal.eventsFor(symbol), query });
    default: throw notFound('未知查询');
  }
}

export function requireMarket(markets, symbol) {
  const market = markets.get(symbol);
  if (!market) throw notFound('此证券尚无本机行情缓存。请先运行 npm run market:sync。');
  return market;
}
