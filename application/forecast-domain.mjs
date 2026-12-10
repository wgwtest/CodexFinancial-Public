// 预测与试验领域逻辑：评分、汇总与五时点基线回放。
// 不访问文件系统，也不依赖 HTTP。
const cents = value => Math.round(value * 100) / 100;

export const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
export const sign = (p, b) => Math.sign(Math.round(p * 100) - Math.round(b * 100));

export function dateTime(v) {
  if (typeof v !== 'string' || !v) return '';
  const s = v.replace(' ', 'T');
  const d = new Date(/Z$|[+-]\d{2}:\d{2}$/.test(s) ? s : s + '+08:00');
  if (!Number.isFinite(+d)) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(d);
}

export function scores(row) {
  const actual = number(row.actual), base = number(row.baseline), point = number(row.point),
    low = number(row.low), high = number(row.high);
  return {
    directionHit: actual === null || base === null || row.direction === null ? null : sign(actual, base) === row.direction,
    error: actual === null || point === null ? null : Math.abs(point - actual),
    baselineError: actual === null || base === null ? null : Math.abs(base - actual),
    intervalHit: actual === null || low === null || high === null ? null : low <= actual && actual <= high,
  };
}

export function summary(rows) {
  const evaluated = rows.filter(r => typeof r.directionHit === 'boolean');
  const points = rows.filter(r => number(r.error) !== null);
  const intervals = rows.filter(r => typeof r.intervalHit === 'boolean');
  const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const returnRows = points.filter(r => number(r.baseline) !== null && r.baseline > 0);
  const majority = rows.filter(r => r.actual !== null && [-1, 0, 1].includes(r.original?.majority_2025 ?? r.original?.majority_direction_2025));
  return {
    count: rows.length,
    evaluated: evaluated.length,
    hits: evaluated.filter(r => r.directionHit).length,
    accuracy: avg(evaluated.map(r => +r.directionHit)),
    mae: avg(points.map(r => r.error)),
    baselineMAE: avg(points.filter(r => r.baselineError !== null).map(r => r.baselineError)),
    maeReturnPP: avg(returnRows.map(r => r.error / r.baseline * 100)),
    baselineReturnMAE: avg(returnRows.filter(r => r.baselineError !== null).map(r => r.baselineError / r.baseline * 100)),
    majorityAccuracy: avg(majority.map(r => +(sign(r.actual, r.baseline) === (r.original.majority_2025 ?? r.original.majority_direction_2025)))),
    coverage: avg(intervals.map(r => +r.intervalHit)),
    intervalCount: intervals.length,
    pointCount: points.length,
    days: new Set(rows.map(r => r.origin.slice(0, 10))).size,
  };
}

/** 把个人记录事件转换为可评分行。 */
export function readRecords(events = []) {
  return events.filter(e => e.type === 'forecast').map(e => {
    const actual = events.find(a => a.type === 'evaluation' && a.forecastId === e.id)?.actual ?? null;
    const row = {
      ...e, actual, methodName: '人工研究记录', cohort: 'records',
      source: e.retrospective ? '界面补录 · 非事前预测' : '界面记录',
      quality: '人工录入 · 未验证', intervalType: '人工研究区间', issued: dateTime(e.recordedAt),
    };
    return { ...row, ...scores(row) };
  });
}

export const schedule = [['09:30', '10:30'], ['10:30', '11:30'], ['11:00', '13:30'], ['14:00', '15:00'], ['14:30', '次交易日10:00']];

const baselineMethods = [
  ['zero', '不变价基线', (price) => price],
  ['momentum', '最近半小时动量', (price, prior) => price + (price - prior)],
  ['mean-reversion', '前收盘均值回归', (price, prior, reference) => price + .25 * (reference - price)],
];

export const modelMetadata = baselineMethods.map(([id, name]) => ({ id, name }));

export function buildModels(days, source) {
  return baselineMethods.map(([id, name, predict]) => ({
    id, name, available: true, note: source + ' · 可复现基线',
    rows: days.slice(1).flatMap((day, index) => schedule.flatMap(([start, end], k) => {
      const previous = days[index];
      if (day.b.length !== 8 || previous.b.length !== 8) return [];
      const preceding = day.b.filter(bar => bar.stamp.slice(11, 16) <= start);
      const baseline = preceding.at(-1)?.c ?? day.open;
      const prior = preceding.at(-2)?.c ?? (preceding.length ? day.open : previous.close);
      const targetDay = k === 4 ? days[index + 2] : day;
      const result = targetDay?.b.find(bar => bar.stamp.slice(11, 16) === (k === 4 ? '10:00' : end));
      if (!result) return [];
      const point = cents(predict(baseline, prior, previous.close));
      const row = {
        id: id + '-' + day.date + '-' + start, method: id, methodName: name,
        origin: day.date + ' ' + start + ':00', target: result.stamp,
        issued: null, baseline, point, low: null, high: null, direction: sign(point, baseline),
        actual: result.c, cohort: 'replay', source, basis: [name], intervalType: '未提供',
      };
      return [{ ...row, ...scores(row) }];
    })),
  }));
}

export const methods = [
  ...modelMetadata.map(({ id, name }) => ({
    id, name, version: '示例 v1', state: 'replay', label: '可复算基线',
    description: '在同一组行情和目标窗口上计算预测与评分。', source: 'market/adapters/synthetic-market.mjs',
  })),
  { id: 'manual', name: '人工记录', version: 'Forecast/v1', state: 'record', label: '本地记录',
    description: '保存判断后可在目标时刻到期后追加实际结果。', source: '本地记录文件' },
];

export const forecastContract = {
  schema: 'Forecast/v1',
  fields: ['id', 'method', 'origin', 'target', 'baseline', 'direction', 'point', 'low', 'high', 'basis', 'recordedAt'],
  rules: ['价格缺失用 null', '由服务器写入记录时间', '原始预测和到期评价分开保存', '历史补录单独标注'],
};
