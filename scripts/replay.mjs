// 回测命令行组合根：读取策略文件与行情、运行回测并可选保存结果。
// 只做参数解析与装配，回测编排位于 application/backtest-service.mjs。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveBacktestInput, runBacktestReport, saveBacktestResult } from '../application/backtest-service.mjs';
import { readInstrumentCatalog } from '../market/adapters/file-instrument-catalog.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { createMarketRepository } from '../market/adapters/file-market-repository.mjs';
import { demoMarket } from '../market/adapters/synthetic-market.mjs';
import { createBacktestRepository } from '../storage/backtest-repository.mjs';
import { createSourceDigest } from '../storage/source-digest.mjs';
import { createStrategyRepository } from '../storage/strategy-repository.mjs';
import { validateStrategy } from '../strategy/backtest.mjs';
import { legacyReplayPresets } from '../strategy/legacy-replay-presets.mjs';
import {
  backtestDirectory, marketDirectory, openBacktestDirectory, personalDirectory,
} from '../storage/paths.mjs';

const ROOT = new URL('../', import.meta.url);
const USAGE = '用法: npm run replay -- [--config 策略文件.json] <数据.json|--demo|--symbol 股票代码> [--capital 本金元] [起始日期] [结束日期] [--save]';

function main() {
  const { values, positionals } = parseArgs({
    options: { demo: { type: 'boolean' }, config: { type: 'string' }, symbol: { type: 'string' },
      capital: { type: 'string' }, save: { type: 'boolean' } },
    allowPositionals: true,
  });

  const namedMarket = values.demo ? 'DEMO' : values.symbol;
  const [inputFile, ...args] = namedMarket ? [null, ...positionals] : positionals;
  if ((!namedMarket && !inputFile) || args.length > 3 || (values.demo && values.symbol) || (values.save && !namedMarket)) {
    throw new Error(USAGE);
  }

  const repository = createStrategyRepository(new URL('./strategy/config/b7-high.json', ROOT));
  const strategy = validateStrategy(values.config ? repository.read(values.config) : repository.read());
  const explicitLegacy = values.capital === undefined && Object.hasOwn(legacyReplayPresets(strategy), args[0]);
  const profileId = explicitLegacy ? args[0]
    : values.capital === undefined ? Object.keys(strategy.profiles ?? {})[0] : undefined;
  const capital = profileId === undefined ? Number(values.capital ?? 100000) : undefined;
  const dates = explicitLegacy ? args.slice(1) : args;
  if (dates.length > 2 || !dates.every(validDate)) throw new Error(USAGE);
  const [requestedStart, to] = dates;

  const catalog = readInstrumentCatalog(new URL('./market/config/instruments.json', ROOT));
  const markets = createMarketRepository({ directory: marketDirectory, catalog, synthetic: demoMarket });
  const market = namedMarket ? markets.get(namedMarket) : null;
  if (namedMarket && !market) throw new Error(namedMarket + ' 尚无行情缓存，请先同步');

  const input = market
    ? resolveBacktestInput(market)
    : { schema: 'BacktestInput/v1', symbol: 'user-provided', days: JSON.parse(fs.readFileSync(inputFile, 'utf8')) };
  const from = requestedStart ?? market?.requestedFrom;
  const source = market ? (market.synthetic ? 'synthetic' : market.quote.source) : 'user-provided';

  const { report, backtest } = runBacktestReport(input, {
    strategy, capital, profileId, from, to, source, symbol: market?.symbol,
    sourceDigest: createSourceDigest(ROOT),
  });

  if (values.save) {
    const directory = openBacktestDirectory(backtestDirectory, marketDirectory, personalDirectory);
    report.saved = saveBacktestResult(createBacktestRepository(directory), { report, backtest, market });
  }

  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
