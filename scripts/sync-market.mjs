// 行情同步组合根：读取证券目录、通过 Provider 拉取载荷并交给行情仓储写入缓存。
// 新增证券只需修改 market/config/instruments.json，本脚本不需要改动。
import assert from 'node:assert/strict';
import { createBaoStockProvider } from '../market/adapters/baostock-provider.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { marketDirectory } from '../storage/paths.mjs';

const oneDay = 86400000;
const isoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const [from = today.slice(0, 4) + '-01-01', to = new Date(Date.parse(today) - oneDay).toISOString().slice(0, 10)] = process.argv.slice(2);
assert(isoDate(from) && isoDate(to) && from <= to && to < today,
  '用法: npm run market:sync -- YYYY-MM-DD YYYY-MM-DD（北京时间，仅已结束日期）');

const catalog = readInstrumentCatalog(new URL('../market/config/instruments.json', import.meta.url));
const provider = createBaoStockProvider();
const markets = createMarketRepository({ directory: marketDirectory, catalog });
const benchmark = catalog.benchmark();

for (const instrument of catalog.list()) {
  const payload = await provider.fetchInstrument({ instrument, benchmark, from, to });
  const market = markets.save(instrument, payload);
  console.log(instrument.name, market.firstDate, market.snapshotDate,
    payload.daily.length + ' 根日线', payload.intraday.length + ' 根30分钟线', payload.actions.length + ' 项公司行为');
}
