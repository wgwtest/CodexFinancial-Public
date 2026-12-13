// 走势页展示成交回放绩效。预测评分和试验控制由台账页使用。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
import { esc, num, newestSchemes, beijingTime } from '../state/format.mjs';

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (value, format) => (value > 0 ? '+' : '') + format(value);

export function backtestForm(state) {
  if (state.boot.archiveOnly) return '<span>只读回放 · 行情缓存不可用</span>';
  const schemes = state.schemes?.strategies?.filter(scheme => scheme.valid) ?? [];
  if (!schemes.length) return '';
  const current = state.boot.strategyRuns.find(run => run.id === state.strategyView);
  const preferred = schemes.find(scheme => scheme.id === current?.strategy && scheme.version === current?.version);
  const selected = state.backtestStrategyFile ?? preferred?.file ?? state.schemes.active;
  const options = newestSchemes(schemes).map(scheme =>
    `<option value="${esc(scheme.file)}" ${scheme.file === selected ? 'selected' : ''}>${esc(scheme.id)} v${esc(scheme.version)}　·　${beijingTime(scheme.profile?.registeredAt)}</option>`).join('');
  const { firstDate, snapshotDate } = state.boot;
  const earliestThisYear = [firstDate, snapshotDate.slice(0, 4) + '-01-01'].sort().at(-1);
  const dates = `min="${esc(firstDate)}" max="${esc(snapshotDate)}"`;
  const busy = state.backtestPending;
  return `<form class="backtest-form" id="backtest-form">
    <label class="strategy-picker">策略<select name="strategyFile" title="策略版本 · 首次登记时间（北京时间，新到旧）">${options}</select></label>
    <button type="button" class="spec-open" data-spec="">策略说明</button>
    <label>模拟本金（元）<input name="capital" type="number" inputmode="decimal" step="0.01" min="0.01" required value="${esc(state.backtestCapital)}"></label>
    <div class="backtest-dates">
      <label>起始日期<input name="from" type="date" ${dates} value="${esc(state.backtestFrom ?? current?.from ?? earliestThisYear)}"></label>
      <label>结束日期<input name="to" type="date" ${dates} value="${esc(state.backtestTo ?? current?.to ?? snapshotDate)}"></label>
    </div>
    <button class="primary" type="submit" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? '正在回测…' : state.backtestDirty ? '重新运行回测' : '运行回测'}</button>
  </form>`;
}

function tradePerformance(state) {
  const book = state.tradeReplay?.books.find(row => row.id === state.strategyView);
  if (!book) {
    return `<section class="strategy-empty" aria-label="策略绩效">
      <span>${state.missingRun ? '所选回放不可用，请重新运行回测。' : '运行回测后显示策略绩效。'}</span><button class="secondary" data-page="schemes">查看历史回测</button>
    </section>`;
  }

  const { counts: fills, tradedDays } = book;
  const tone = book.liquidationNet < 0 ? 'loss' : book.liquidationNet > 0 ? 'gain' : '';
  return `<section class="strategy-performance" data-draft="${!!state.backtestDirty}" aria-label="策略绩效">
    <dl class="strategy-metrics">
      <div class="strategy-metric">
        <dt>初始本金</dt><dd>${money.format(book.capital).replace(/\.00$/, '')} <span>元</span></dd>
      </div>
      <div class="strategy-metric strategy-profit ${tone}" title="扣除交易费用及期末未平仓的估计退出成本">
        <dt>扣费净盈亏</dt><dd id="strategy-net">${signed(book.liquidationNet, v => money.format(v))} <span>元</span></dd>
      </div>
      <div class="strategy-metric strategy-profit ${tone}" title="扣费净盈亏除以初始本金">
        <dt>净收益率</dt><dd id="strategy-return">${signed(book.liquidationReturnPct, v => num(v))}%</dd>
      </div>
      <div class="strategy-metric" title="买入 ${fills.buy + fills.add} 笔（含补仓 ${fills.add} 笔） · 卖出 ${fills.sell} 笔 · ${tradedDays} 个交易日有成交">
        <dt>模拟成交</dt><dd id="strategy-fills">${book.trades.length} <span>笔</span></dd>
      </div>
      <div class="strategy-metric" title="回测期间账户权益峰谷跌幅">
        <dt>最大回撤</dt><dd id="strategy-drawdown">${num(book.maxDDPct)}%</dd>
      </div>
      <div class="strategy-metric" title="期末持仓 ${book.finalShares} 股">
        <dt>最高投入</dt><dd>${money.format(book.maxDeployed)} <span>元</span></dd>
      </div>
    </dl>
  </section>`;
}

export function overview(state, chart) {
  return `<section class="panel plot-panel ${state.strategyView ? 'trade-replay-view' : ''}">
    ${tradePerformance(state)}<div class="chart">${chart}</div>
  </section>`;
}
