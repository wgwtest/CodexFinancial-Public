// 预测记录应用服务：校验并追加预测与到期评价。
// 记录保持追加式事实，不覆盖原预测；权限与来源由调用方保证。
import { dateTime, number } from './forecast-domain.mjs';
import { conflict, invalidInput, notFound } from './errors.mjs';

/**
 * 创建预测记录。
 * @param {object} repository 个人记录仓储端口
 * @param {object} command 预测命令
 * @param {string} symbol 当前证券
 */
export function createForecast(repository, command, symbol) {
  if (command.method !== 'manual') {
    throw conflict('该方法尚未接入推理；不能将手工输入记成模型运行结果');
  }
  const origin = dateTime(command.origin), target = dateTime(command.target);
  const now = dateTime(new Date().toISOString());
  if (!origin || !target || target <= origin || origin > now) {
    throw invalidInput('输入截点须已发生，目标须晚于截点');
  }
  if (number(command.baseline) === null || command.baseline <= 0 || ![-1, 0, 1].includes(command.direction)) {
    throw invalidInput('请填写有效基准价和方向');
  }
  const point = number(command.point), low = number(command.low), high = number(command.high);
  if ((point !== null && point <= 0) || (low === null) !== (high === null) ||
      (low !== null && (low <= 0 || high < low))) {
    throw invalidInput('终点价和区间格式不正确');
  }
  if (typeof command.basis !== 'string' || !command.basis.trim() || command.basis.length > 4000 ||
      typeof command.source !== 'string' || !command.source.trim()) {
    throw invalidInput('请填写判断依据和输入数据来源');
  }
  return repository.append({
    type: 'forecast', id: repository.newId(), method: 'manual', symbol, origin, target,
    baseline: command.baseline, direction: command.direction, point, low, high,
    basis: [command.basis.trim()], inputSource: command.source.slice(0, 500),
    recordedAt: new Date().toISOString(), retrospective: target <= now, actual: null,
  });
}

/** 追加到期评价；同一预测只能评价一次，且必须已到目标时刻。 */
export function evaluateForecast(repository, command, symbol) {
  const events = repository.eventsFor(symbol);
  const forecast = events.find(event => event.type === 'forecast' && event.id === command.forecastId);
  if (!forecast) throw notFound('仅可评价界面新增记录');
  if (events.some(event => event.type === 'evaluation' && event.forecastId === command.forecastId)) {
    throw conflict('该记录已评分，不能覆盖原评价');
  }
  if (dateTime(new Date().toISOString()) < forecast.target) {
    throw conflict('尚未到目标时刻');
  }
  if (number(command.actual) === null || command.actual <= 0 ||
      typeof command.source !== 'string' || !command.source.trim()) {
    throw invalidInput('需要有效实际价格及来源');
  }
  return repository.append({
    type: 'evaluation', forecastId: command.forecastId, actual: command.actual,
    source: command.source.slice(0, 500), recordedAt: new Date().toISOString(),
  });
}

/** 导出当前证券的全部记录事件。 */
export function exportRecords(repository, symbol, contract) {
  return { exportedAt: new Date().toISOString(), contract, events: repository.eventsFor(symbol) };
}

/** 在线推理尚未接入；保持显式拒绝，不伪造模型运行结果。 */
export function rejectPrediction() {
  throw conflict('原型尚未接入在线模型推理，未生成预测');
}
