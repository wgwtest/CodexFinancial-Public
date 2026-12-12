import { esc, num, percent } from '../state/format.mjs';

export function datasetControls(state) {
  const current = state.catalog.find(entry => entry.id === state.experiment);
  const options = state.catalog.map(x =>
    `<option value="${x.id}" ${x.id === current.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const presets = [['day', '最近1日'], ['month', '本月'], ['year', '全部']].map(([id, label]) =>
    `<button data-range="${id}" class="${state.rangePreset === id ? 'active' : ''}">${label}</button>`).join('');
  const bounds = `min="${state.boot.firstDate}" max="${state.boot.snapshotDate}"`;
  return `<div class="experiment-controls"><label>试验 <select id="experiment-select" aria-label="选择试验">${options}</select></label><div class="range-presets" role="group" aria-label="统计日期范围">${presets}</div><label class="date-range">输入截点 <input id="range-from" type="date" aria-label="统计开始日期" ${bounds} value="${state.rangeFrom}"> — <input id="range-to" type="date" aria-label="统计结束日期" ${bounds} value="${state.rangeTo}"></label><label class="common-toggle" title="仅按所有可用方法都预测过的相同输入截点、目标时刻与基准价格比较；不同试验不混排"><input id="matched-windows" type="checkbox" ${state.matched ? 'checked' : ''}>共同窗口</label></div>`;
}

export function performance(state) {
  const a = state.analysis, s = a.summary;
  const directionGap = s.accuracy !== null && s.majorityAccuracy !== null ? (s.accuracy - s.majorityAccuracy) * 100 : null;
  const comparison = directionGap === null ? '按涨 / 平 / 跌判断，非交易盈利胜率'
    : (directionGap < 0 ? '低于' : '高于') + '固定多数类基线 ' + num(Math.abs(directionGap)) + ' 个百分点';
  const models = state.catalog.find(entry => entry.id === state.experiment).models.map(m =>
    `<option value="${esc(m.id)}" ${m.id === state.method ? 'selected' : ''} ${m.available ? '' : 'disabled'}>${esc(m.name)}${m.available ? '' : ' · 未运行'}</option>`).join('');
  const datasetKind = state.dataset === 'replay' ? (state.boot.synthetic ? '合成回放' : '历史回放') : '记录评价';
  return `<section class="selected-performance score-strip" aria-label="所选模型预测效果"><div class="score-model"><span class="score-eyebrow">所选模型 · 预测成绩</span><label class="score-model-picker"><select id="model-select" aria-label="选择预测模型" title="${esc(a.method.name)}">${models}</select></label><span class="score-scope">${a.scope.from ?? '无可用样本'}${a.scope.to ? ' — ' + a.scope.to : ''}</span><span class="score-kind">${state.matched ? '共同窗口' : '各自样本'} · ${datasetKind}</span></div><div class="score-stat score-primary" title="预测方向与实际方向相同的比例；非交易盈利胜率"><span class="score-label">方向预测成功率</span><b id="metric-accuracy">${percent(s.accuracy)}</b><small>${s.hits} / ${s.evaluated} 次方向正确</small><span class="score-comparison">${comparison}</span></div><div class="score-stat" title="预测终点与实际终点的平均绝对误差，越低越好"><span class="score-label">价格平均误差 <em>越低越好</em></span><b id="metric-mae">${num(s.mae === null ? null : s.mae * 100)}分</b><small>不变价基线 ${num(s.baselineMAE === null ? null : s.baselineMAE * 100)}分</small><span class="score-comparison">涨跌幅误差 ${num(s.maeReturnPP, 3)} 个百分点</span></div><div class="score-stat" title="实际终点落入所预测区间的比例；区间宽度不同不能只比这个值"><span class="score-label">预测区间覆盖率</span><b id="metric-coverage">${percent(s.coverage)}</b><small>${s.intervalCount} 次有区间预测</small><span class="score-comparison">覆盖率须结合区间宽度判断</span></div><div class="score-stat score-samples"><span class="score-label">已评价样本</span><b id="metric-samples">${s.evaluated}次</b><small>${s.days} 交易日${a.pending ? ' · ' + a.pending + '次待评' : ''}</small><span class="score-comparison">同一日期范围内统计</span></div></section><div class="experiment-description score-footnote" title="${esc(a.experiment.description)}">${esc(a.experiment.description)}；方向成功率不代表赚钱概率。</div>`;
}
