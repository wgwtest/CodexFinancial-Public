import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const hexDigest = /^[a-f0-9]{64}$/;
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function saveJson(file, payload) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(payload) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

// Adapts the execution ledger to the chart's trade marker contract.
export function chartBook(id, { config, summary, trades, orders }) {
  const splits = orders.filter(order => order.side === 'split');
  let shares = 0, index = 0;
  return {
    id, capital: summary.capital, starterPct: config.betaWeights[0] * 100,
    net: summary.liquidationNet, returnPct: 100 * summary.liquidationNet / summary.capital,
    maxDDPct: summary.maxDDPct, maxDeployed: summary.maxDeployed, finalShares: summary.shares,
    trades: trades.map(trade => {
      while (index < splits.length && splits[index].stamp <= trade.stamp) {
        shares = splits[index++].newQty;
      }
      const sell = trade.side === 'sell';
      shares = sell ? shares - trade.qty : trade.sharesAfter;
      return {
        kind: sell ? 'sell' : trade.step > 0 ? 'add' : 'buy',
        time: trade.fillWindowEnd, price: trade.price, shares: trade.qty, holdings: shares,
        fee: trade.fee, net: trade.net ?? null, reason: trade.reason ?? null,
      };
    }),
  };
}

export function backtestStore(directory) {
  const runs = path.join(directory, 'runs');
  const snapshots = path.join(directory, 'snapshots');
  function get(id, symbol) {
    if (!hexDigest.test(id)) return null;
    const result = readJson(path.join(runs, id + '.json'));
    return result?.meta?.symbol === symbol ? result : null;
  }

  function list(symbol) {
    if (!fs.existsSync(runs)) return [];
    return fs.readdirSync(runs, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name))
      .flatMap(entry => {
        const result = get(entry.name.slice(0, -5), symbol);
        return result ? [result.meta] : [];
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  function candles(id, symbol, frame) {
    const stored = get(id, symbol);
    if (!stored || !hexDigest.test(stored.meta.snapshot)) return null;
    return readJson(path.join(snapshots, stored.meta.snapshot + '.json'))?.[frame] ?? null;
  }

  function save(report, market, backtest) {
    const { summary, strategy, input } = report;
    const frames = Object.fromEntries(['1d', '1h', '30m'].map(frame =>
      [frame, market.candles(frame, summary.from, summary.to)]));
    const snapshot = digest(frames);
    const id = digest({ strategy, input, execution: report.config, snapshot, summary });
    const existing = get(id, market.symbol);
    if (existing) return existing.meta;
    const meta = {
      id, strategy: strategy.id, version: strategy.version, profile: strategy.profile, symbol: market.symbol,
      from: summary.from, to: summary.to, source: market.quote.source + ' · ' + input.executionResolution,
      snapshot, comparisonKey: digest({
        symbol: market.symbol, from: summary.from, to: summary.to, capital: summary.capital,
        input: input.digest, exchange: report.execution, snapshot, engine: input.engineHash,
      }),
      metrics: { net: summary.liquidationNet, capital: summary.capital, maxDDPct: summary.maxDDPct, maxDeployed: summary.maxDeployed },
      createdAt: new Date().toISOString(),
    };
    const result = {
      format: 'ResearchBacktest/v1',
      meta, provenance: input, config: report.config, summary,
      book: chartBook(id, backtest),
    };
    fs.mkdirSync(runs, { recursive: true });
    fs.mkdirSync(snapshots, { recursive: true });
    const snapshotPath = path.join(snapshots, snapshot + '.json');
    if (!fs.existsSync(snapshotPath)) saveJson(snapshotPath, frames);
    saveJson(path.join(runs, id + '.json'), result);
    return meta;
  }
  return { list, get, candles, save };
}
