// 走势页展示成交回放绩效。预测评分和试验控制由台账页使用。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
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
  if (state.analysis.experiment.type === 'paper-strategy') return strategyPerformance(state);
  const a = state.analysis, s = a.summary;
  const directionGap = s.accuracy !== null && s.majorityAccuracy !== null ? (s.accuracy - s.majorityAccuracy) * 100 : null;
  const comparison = directionGap === null ? '按涨 / 平 / 跌判断，非交易盈利胜率'
    : (directionGap < 0 ? '低于' : '高于') + '固定多数类基线 ' + num(Math.abs(directionGap)) + ' 个百分点';
  const models = state.catalog.find(entry => entry.id === state.experiment).models.map(m =>
    `<option value="${esc(m.id)}" ${m.id === state.method ? 'selected' : ''} ${m.available ? '' : 'disabled'}>${esc(m.name)}${m.available ? '' : ' · 未运行'}</option>`).join('');
  const datasetKind = state.dataset === 'replay' ? (state.boot.synthetic ? '合成回放' : '历史回放') : '记录评价';
  return `<section class="selected-performance score-strip" aria-label="所选模型预测效果"><div class="score-model"><span class="score-eyebrow">所选模型 · 预测成绩</span><label class="score-model-picker"><select id="model-select" aria-label="选择预测模型" title="${esc(a.method.name)}">${models}</select></label><span class="score-scope">${a.scope.from ?? '无可用样本'}${a.scope.to ? ' — ' + a.scope.to : ''}</span><span class="score-kind">${state.matched ? '共同窗口' : '各自样本'} · ${datasetKind}</span></div><div class="score-stat score-primary" title="预测方向与实际方向相同的比例；非交易盈利胜率"><span class="score-label">方向预测成功率</span><b id="metric-accuracy">${percent(s.accuracy)}</b><small>${s.hits} / ${s.evaluated} 次方向正确</small><span class="score-comparison">${comparison}</span></div><div class="score-stat" title="预测终点与实际终点的平均绝对误差，越低越好"><span class="score-label">价格平均误差 <em>越低越好</em></span><b id="metric-mae">${num(s.mae === null ? null : s.mae * 100)}分</b><small>不变价基线 ${num(s.baselineMAE === null ? null : s.baselineMAE * 100)}分</small><span class="score-comparison">涨跌幅误差 ${num(s.maeReturnPP, 3)} 个百分点</span></div><div class="score-stat" title="实际终点落入所预测区间的比例；区间宽度不同不能只比这个值"><span class="score-label">预测区间覆盖率</span><b id="metric-coverage">${percent(s.coverage)}</b><small>${s.intervalCount} 次有区间预测</small><span class="score-comparison">覆盖率须结合区间宽度判断</span></div><div class="score-stat score-samples"><span class="score-label">已评价样本</span><b id="metric-samples">${s.evaluated}次</b><small>${s.days} 交易日${a.pending ? ' · ' + a.pending + '次待评' : ''}</small><span class="score-comparison">同一日期范围内统计</span></div></section><div class="experiment-description score-footnote" title="${esc(a.experiment.description)}">${esc(a.experiment.description)}；方向成功率不代表赚钱概率。</div>`;
}

export function paperResult(state) {
  const p = state.analysis.paper;
  if (!p) return '';
  if (state.analysis.experiment.type === 'paper-strategy') {
    return '<div class="paper-result-strip"><strong>固定策略</strong><span>预测收益＞0.75%买入；＜0或满5交易日退出</span><span>分类版用独立0.55/0.45阈值</span><span class="paper-note">含费 · T+1 · 4000元模拟 · 已见历史筛选</span></div>';
  }
  const money = v => (v > 0 ? '+' : '') + num(v) + '元';
  return `<div class="paper-result-strip" aria-label="所选模型固定策略模拟结果"><strong>交易模拟</strong><span>扣费净收益 <b class="${p.net_profit_cny < 0 ? 'paper-negative' : 'paper-positive'}">${money(p.net_profit_cny)}</b></span><span>${p.round_trips}次往返 · 最大回撤 ${percent(p.max_drawdown)}</span><span>延迟30交易分钟 <b class="${p.one_bar_execution_delay.net_profit_cny < 0 ? 'paper-negative' : 'paper-positive'}">${money(p.one_bar_execution_delay.net_profit_cny)}</b></span><span class="paper-note" title="假设资金4000元；最多200股且含费可负担；预测涨跌超过±0.25个百分点切换仓位；佣金万三每笔最低5元，印花税/过户费按配置，滑点每股1分；遵守T+1。已有历史回顾，非未来收益保证。">固定规则 · 模拟账户 · 非盲测 ⓘ</span></div>`;
}

function strategyPerformance(state) {
  const a = state.analysis, p = a.paper, d = p?.one_bar_execution_delay;
  const money = v => typeof v === 'number' ? (v >= 0 ? '+' : '') + num(v) + '元' : '未运行此区间';
  const models = state.catalog.find(entry => entry.id === state.experiment).models.map(m =>
    `<option value="${esc(m.id)}" ${m.id === state.method ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  return `<section class="selected-performance score-strip" aria-label="所选策略模拟净收益"><div class="score-model"><span class="score-eyebrow">所选模型 · 交易模拟</span><label class="score-model-picker"><select id="model-select" aria-label="选择预测模型">${models}</select></label><span class="score-scope">${esc(a.range.from)} — ${esc(a.range.to)}</span><span class="score-kind">独立模拟账户 · 非真实持仓</span></div><div class="score-stat score-primary"><span class="score-label">扣费模拟净收益</span><b id="metric-profit">${p ? money(p.net_profit_cny) : '—'}</b><small>${p ? '本金4000元 · 回报 ' + percent(p.net_return) : '未按此起止日期独立重跑模拟'}</small><span class="score-comparison">不是方向预测成功率</span></div><div class="score-stat"><span class="score-label">最大回撤</span><b id="metric-drawdown">${percent(p?.max_drawdown)}</b><small>30分钟收盘标记权益</small><span class="score-comparison">包含持仓浮亏和已扣费用</span></div><div class="score-stat"><span class="score-label">完整往返交易</span><b id="metric-roundtrips">${p ? p.round_trips + '次' : '—'}</b><small>盈利交易比例 ${percent(p?.profitable_round_trips_fraction)}</small><span class="score-comparison">当前模拟持仓 ${p ? p.final_shares + '股' : '—'}</span></div><div class="score-stat score-samples"><span class="score-label">延迟30交易分钟</span><b id="metric-delayed-profit">${d ? money(d.net_profit_cny) : '—'}</b><small>同规则重新模拟成交</small><span class="score-comparison">固定成交再加1分成本：${p?.fixed_tape_extra_cost ? money(p.fixed_tape_extra_cost.net_profit_cny) : '—'}</span></div></section><div class="experiment-description score-footnote">${esc(a.experiment.description)} ${p ? '上半年/后期分段与失败候选保留；模拟盈利不是前瞻验证通过。' : '当前区间只筛选预测记录，没有挪用全年收益。'}</div>`;
}

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (value, format) => (value > 0 ? '+' : '') + format(value);

function tradePerformance(state) {
  const { strategyRuns } = state.boot;
  const selected = strategyRuns.find(run => run.id === state.strategyView);
  const options = strategyRuns.map(run =>
    `<option value="${esc(run.id)}" ${selected === run ? 'selected' : ''}>${esc(run.strategy)} v${esc(run.version)} · ${esc(run.profile)} 情景 · ${esc(run.from)} 至 ${esc(run.to)}</option>`).join('');
  const picker = `<select id="strategy-trade-select" aria-label="策略成交回放">
    <option value="" ${selected ? '' : 'selected'}>仅看行情</option>${options}</select>`;
  const book = state.tradeReplay?.books.find(row => row.id === state.strategyView);
  if (!book || !selected) {
    const message = strategyRuns.length ? '选择一份成交回放，就能查看交易指标。' : '当前股票还没有可查看的策略回放。';
    return `<section class="strategy-empty" aria-label="策略绩效">
      ${strategyRuns.length ? `<label>成交回放 ${picker}</label>` : ''}
      <span>${message}</span><button class="secondary" data-page="schemes">查看方案</button>
    </section>`;
  }

  const fills = { buy: 0, add: 0, sell: 0 };
  for (const trade of book.trades) fills[trade.kind]++;
  const tradedDays = new Set(book.trades.map(trade => trade.time.slice(0, 10))).size;
  const tone = book.net < 0 ? 'loss' : book.net > 0 ? 'gain' : '';
  return `<section class="selected-performance score-strip strategy-performance" aria-label="策略绩效">
    <div class="score-model">
      <label class="score-eyebrow" for="strategy-trade-select">策略 · 成交回放</label>
      <div class="score-model-picker">${picker}</div>
      <span class="score-scope">${esc(selected.from)} — ${esc(selected.to)}</span>
      <span class="score-kind">${state.boot.synthetic ? '合成演示' : '历史回测'} · 模拟本金 ${money.format(book.capital)} 元</span>
    </div>
    <div class="score-stat score-primary strategy-profit ${tone}" title="扣除交易费用及期末未平仓的估计退出成本">
      <span class="score-label">扣费净盈亏</span>
      <b id="strategy-net">${signed(book.net, v => money.format(v))} 元</b>
      <small>净收益率 ${signed(book.returnPct, v => num(v))}% · 计入期末持仓估值</small>
    </div>
    <div class="score-stat">
      <span class="score-label">模拟成交笔数</span>
      <b id="strategy-fills">${book.trades.length} 笔</b>
      <small>买入 ${fills.buy + fills.add} 笔（补仓 ${fills.add}） · 卖出 ${fills.sell} 笔</small>
      <small>${tradedDays} 个交易日有成交</small>
    </div>
    <div class="score-stat">
      <span class="score-label">最大回撤</span><b id="strategy-drawdown">${num(book.maxDDPct)}%</b>
      <small>回测期间账户权益峰谷跌幅</small>
    </div>
    <div class="score-stat score-samples">
      <span class="score-label">最高投入</span><b>${money.format(book.maxDeployed)} 元</b>
      <small>期末持仓 ${book.finalShares} 股</small>
    </div>
  </section>`;
}

export function overview(state, chart) {
  return `<section class="panel plot-panel ${state.strategyView ? 'trade-replay-view' : ''}">
    ${tradePerformance(state)}<div class="chart">${chart}</div>
  </section>`;
}
