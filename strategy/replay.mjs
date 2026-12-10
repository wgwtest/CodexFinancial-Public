import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCandidate } from './engine.mjs';

const parameters = JSON.parse(fs.readFileSync(new URL('./b7-high.json', import.meta.url), 'utf8'));
const joint = { strictFill: true, delay: 1, slip: .03, penetration: .02, fixedExitFill: true, roundFees: true, fineExecution: true };
export const books = {
  32: { capital: 78784, starterPct: 11.5 },
  64: { capital: 157568, starterPct: 10.75 },
};

export function replay(days, { book = '32', from, to } = {}) {
  if (!Object.hasOwn(books, book)) throw new Error('资金情景必须是 32 或 64');
  const { capital, starterPct } = books[book];
  const start = days.findIndex(day => !from || day.date >= from);
  const end = days.findLastIndex(day => !to || day.date <= to);
  if (start < 0 || start > end) throw new Error('回测区间内没有交易日');
  return runCandidate(days, { capital, start, end }, {
    ...parameters,
    ...joint,
    betaWeights: [starterPct / 100, ...parameters.betaWeights.slice(1)],
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, book = '32', from, to] = process.argv.slice(2);
  if (!input) {
    console.error('用法: node strategy/replay.mjs <数据.json|--demo> [32|64] [起始日期] [结束日期]');
    process.exitCode = 1;
  } else {
    const days = input === '--demo'
      ? (await import('../lib/demo.mjs')).demoDays
      : JSON.parse(fs.readFileSync(input, 'utf8'));
    const { summary, trades } = replay(days, { book, from, to });
    console.log(JSON.stringify({ source: input === '--demo' ? 'synthetic' : 'user-provided', summary, trades }, null, 2));
  }
}
