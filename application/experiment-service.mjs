// 试验应用服务：五时点基线回放与本地记录对比。
// 不访问文件系统，也不依赖 HTTP。
import { buildModels, readRecords, summary } from './forecast-domain.mjs';
import { validDate } from '../market/contracts/instrument-catalog.mjs';
import { invalidInput } from './errors.mjs';

const modelCache = new WeakMap();

function modelsFor(market) {
  if (!modelCache.has(market)) modelCache.set(market, buildModels(market.days, market.quote.source));
  return modelCache.get(market);
}

const key = row => [row.origin, row.target, row.baseline].join('|');

function experiments(events, market) {
  return [
    {
      id: 'five-hour',
      name: market.synthetic ? '五时点合成回放' : '五时点历史回放',
      description: market.quote.source + '。五个固定时点，14:30 的目标跨到下一交易日。',
      defaultMatched: true,
      models: modelsFor(market),
    },
    {
      id: 'records',
      name: '本地新增记录',
      description: '人工录入和历史补录。按实际记录时间和目标时间区分。',
      defaultMatched: false,
      models: [{ id: 'manual', name: '人工记录', available: true, rows: readRecords(events) }],
    },
  ];
}

function bounds(rows) {
  const dates = rows.map(row => row.origin.slice(0, 10)).sort();
  return { from: dates[0] ?? null, to: dates.at(-1) ?? null };
}

export function experimentCatalog(events, market) {
  return experiments(events, market).map(experiment => ({
    id: experiment.id, name: experiment.name, description: experiment.description,
    defaultMatched: experiment.defaultMatched,
    models: experiment.models.map(model => ({
      ...model, rows: undefined, ...bounds(model.rows ?? []),
      count: model.rows?.length ?? 0, evaluated: model.available ? summary(model.rows).evaluated : 0,
    })),
  }));
}

/**
 * 生成试验视图。
 * @param {object[]} events 当前证券的记录事件
 * @param {object} market 行情快照
 * @param {object} [options]
 */
export function experimentView(events, market, { experiment = 'five-hour', method, from = market.firstDate,
  to = market.snapshotDate, matched = true } = {}) {
  if (!validDate(from) || !validDate(to) || from > to) throw invalidInput('请选择有效起止日期');
  const selected = experiments(events, market).find(candidate => candidate.id === experiment);
  if (!selected) throw invalidInput('未知试验');
  const available = selected.models.filter(model => model.available);
  const chosen = method ? selected.models.find(model => model.id === method) : available[0];
  if (!chosen?.available) throw invalidInput('所选方法尚未运行，不能生成成绩');
  const inRange = row => row.origin.slice(0, 10) >= from && row.origin.slice(0, 10) <= to;
  const sets = available.map(model => new Set(model.rows.filter(row => inRange(row) && row.actual !== null).map(key)));
  const common = new Set([...(sets[0] ?? [])].filter(entry => sets.every(set => set.has(entry))));
  const filter = rows => rows.filter(row => inRange(row) && (!matched || row.actual === null || common.has(key(row))));
  const rows = filter(chosen.rows);
  return {
    experiment: { id: selected.id, name: selected.name, type: selected.type ?? 'prediction', description: selected.description },
    method: { id: chosen.id, name: chosen.name, note: chosen.note },
    range: { from, to, matched, commonCompleted: common.size },
    scope: bounds(rows),
    rows,
    summary: summary(rows),
    paper: null,
    comparison: available.map(model => ({ id: model.id, name: model.name, ...bounds(filter(model.rows)), ...summary(filter(model.rows)) })),
    pending: rows.filter(row => row.actual === null).length,
  };
}
