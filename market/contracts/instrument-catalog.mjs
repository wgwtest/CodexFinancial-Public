// 行情领域合同：证券目录、行情快照与回测输入的稳定形状。
// 不绑定 BaoStock 协议，也不依赖策略核心。
export const INSTRUMENT_CATALOG_SCHEMA = 'InstrumentCatalog/v1';
export const MARKET_SNAPSHOT_SCHEMA = 'MarketSnapshot/v1';
export const BACKTEST_INPUT_SCHEMA = 'BacktestInput/v1';

const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
export const validDate = value => typeof value === 'string' && dateFormat.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** 校验证券目录配置；新增证券只需增加目录项，不修改同步、HTTP 或回测核心。 */
export function validateInstrumentCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object') throw new Error('证券目录需要是对象');
  if (catalog.schema !== INSTRUMENT_CATALOG_SCHEMA) {
    throw new Error('证券目录 schema 必须是 ' + INSTRUMENT_CATALOG_SCHEMA);
  }
  if (!Array.isArray(catalog.instruments) || !catalog.instruments.length) {
    throw new Error('证券目录需要至少一个证券');
  }
  const seen = new Set();
  for (const instrument of catalog.instruments) {
    for (const key of ['symbol', 'name', 'ticker']) {
      if (typeof instrument?.[key] !== 'string' || !instrument[key].trim()) {
        throw new Error('证券目录项缺少有效字段 ' + key);
      }
    }
    if (seen.has(instrument.symbol)) throw new Error('证券目录存在重复代码 ' + instrument.symbol);
    seen.add(instrument.symbol);
  }
  const benchmark = catalog.benchmark;
  if (!benchmark || typeof benchmark.symbol !== 'string' || typeof benchmark.name !== 'string' ||
    typeof benchmark.ticker !== 'string') {
    throw new Error('证券目录需要有效的基准指数');
  }
  return catalog;
}

/** 证券目录端口：按代码查询证券定义。 */
export function createInstrumentCatalog(catalog) {
  validateInstrumentCatalog(catalog);
  const bySymbol = new Map(catalog.instruments.map(instrument => [instrument.symbol, instrument]));
  return {
    list: () => catalog.instruments.map(instrument => ({ ...instrument })),
    get: symbol => bySymbol.get(symbol) ?? null,
    benchmark: () => ({ ...catalog.benchmark }),
  };
}
