import { toBacktestInput } from './backtest-input.mjs';
// 行情文件仓储：只负责缓存读写和替换，不负责策略判断。
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../../shared/atomic-write.mjs';
import { normalizeMarket } from './normalize-market.mjs';

/**
 * 创建行情仓储。
 * @param {object} options
 * @param {string} options.directory 行情缓存目录
 * @param {object} options.catalog 证券目录端口
 * @param {object} [options.synthetic] 合成行情快照
 */
export function createMarketRepository({ directory, catalog, synthetic }) {
  const marketFile = symbol => path.join(directory, symbol + '.json');
  const cache = new Map();

  function available(symbol) {
    return symbol === synthetic?.symbol ? true : fs.existsSync(marketFile(symbol));
  }

  function get(symbol) {
    if (synthetic && symbol === synthetic.symbol) return synthetic;
    const instrument = catalog.get(symbol);
    if (!instrument) return null;
    const file = marketFile(symbol);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    const previous = cache.get(symbol);
    if (previous?.mtime === stat.mtimeMs && previous.size === stat.size) return previous.market;
    const market = normalizeMarket(instrument, JSON.parse(fs.readFileSync(file, 'utf8')), catalog.benchmark());
    cache.set(symbol, { mtime: stat.mtimeMs, size: stat.size, market });
    return market;
  }

  function list() {
    const entries = catalog.list().map(({ symbol, name }) => ({ symbol, name, available: available(symbol) }));
    if (synthetic) entries.push({ symbol: synthetic.symbol, name: synthetic.name, available: true });
    return entries;
  }

  /** 写入原始行情载荷；必须先通过标准化校验才允许替换缓存。 */
  function save(instrument, payload) {
    const market = normalizeMarket(instrument, payload, catalog.benchmark());
    if (!market.candles('30m', payload.requestedFrom ?? market.firstDate, market.snapshotDate).rows.length) {
      throw new Error(instrument.symbol + ' 无与日线对齐的分钟数据');
    }
    toBacktestInput(market);
    fs.mkdirSync(directory, { recursive: true });
    writeJsonAtomic(marketFile(instrument.symbol), payload);
    cache.delete(instrument.symbol);
    return market;
  }

  return { get, list, save, available };
}
