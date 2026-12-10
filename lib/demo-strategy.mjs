import { demoDays, snapshotDate } from './demo.mjs';
import { chartBook } from './backtest-results.mjs';
import { defaultStrategy, replay } from '../strategy/replay.mjs';

export const demoStrategy = {
  strategy: defaultStrategy.id,
  version: defaultStrategy.version,
  symbol: 'DEMO',
  from: demoDays[0].date,
  to: snapshotDate,
  source: '合成示例行情 · 五分钟撮合代理',
  books: Object.keys(defaultStrategy.profiles).map(id => chartBook(id, replay(demoDays, { book: id }))),
};
