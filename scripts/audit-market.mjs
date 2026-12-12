import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { auditMarket } from '../market/audit.mjs';
import { marketDirectory } from '../storage/paths.mjs';

try {
  const { values } = parseArgs({ options: {
    symbol: { type: 'string' }, reference: { type: 'string' }, strict: { type: 'boolean' }, details: { type: 'boolean' },
  } });
  const catalog = readInstrumentCatalog(new URL('../market/config/instruments.json', import.meta.url));
  const repo = createMarketRepository({ directory: marketDirectory, catalog });
  const market = repo.get(values.symbol);
  if (!market) throw new Error('请使用 --symbol 指定已同步的证券');
  const ref = values.reference === undefined ? undefined :
    JSON.parse(fs.readFileSync(values.reference, 'utf8').replace(/^\uFEFF/, ''));
  const audit = auditMarket(market, ref);
  const { rangeDifferences, volumeDifferences, missingBenchmark, cross, ...summary } = audit;
  console.log(JSON.stringify(values.details ? audit : {
    ...summary, cross: cross && { ...cross, differences: cross.differences.length },
  }, null, 2));
  if (values.strict && !audit.strictPass) process.exitCode = 2;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
