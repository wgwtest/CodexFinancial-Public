import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { resolveBacktestInput } from '../application/backtest-service.mjs';
import { createValidationSession } from '../application/validation-session.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createValidationRepository } from '../storage/validation-repository.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { backtestDirectory, marketDirectory, openBacktestDirectory, personalDirectory } from '../storage/paths.mjs';

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    session: { type: 'string' }, final: { type: 'string' }, history: { type: 'boolean' },
  } });
  const repository = createValidationRepository(openBacktestDirectory(backtestDirectory, marketDirectory, personalDirectory));
  if (values.history && !positionals.length && Object.keys(values).length === 1) {
    console.log(JSON.stringify(repository.list(), null, 2));
  } else {
    if (values.history || positionals.length !== 1 || ('session' in values) !== ('final' in values)) {
      throw new Error('用法 npm run validate:study -- 计划.json [--session 会话摘要 --final 选定配置摘要] 或 --history');
    }
    const root = new URL('../', import.meta.url);
    const { symbol, ...plan } = JSON.parse(fs.readFileSync(positionals[0], 'utf8').replace(/^\uFEFF/, ''));
    const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', root));
    const market = createMarketRepository({ directory: marketDirectory, catalog, synthetic: demoMarket }).get(symbol);
    if (!market) throw new Error('未找到对应行情');
    const session = createValidationSession(resolveBacktestInput(market), plan, createSourceDigest(root), repository);
    if ('session' in values && values.session !== session.sessionId) throw new Error('验证计划、源码或数据已变化');
    console.log(JSON.stringify('final' in values ? session.finalize(values.final) : session, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
