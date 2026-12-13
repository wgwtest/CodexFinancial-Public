// 明细按窗口配对观察与事后事件，不在界面反算信号。
import { sellPlanFor, sellPlanStatus } from '../state/sell-plan.mjs';
import { esc, num } from '../state/format.mjs';

const reasons = {
  price_cage_rejected: '价格笼子拒绝', t_plus_one: '可卖股数不足', cash: '可用资金不足',
  risk_budget: '超出风险预算', limit_or_liquidity: '未满足价格或流动性要求', risk_order_unfilled: '退出未成交',
  forced_missed_order: '模拟漏单', target_exit: '达标兑现', trail_exit: '跟踪退出', time_exit: '到期退出',
  account_loss_exit: '账户风控', loss_exit: '亏损风控',
};

function describe(event, row) {
  const reason = reasons[event.reason] ?? event.reason;
  switch (event.type) {
    case 'blocked':
      if (event.reason === 'daily_price_limit') {
        return '拒绝 ' + num(event.limit) + '，当日范围 ' + num(event.lower) + '–' + num(event.upper);
      }
      return reason;
    case 'submitted': return event.orderType === 'market' ? reason + ' · 市价' : null;
    case 'threshold': return event.key === 'arm' && row.close < event.target ? '收盘未达激活价' : null;
    case 'triggered': return row.after?.node === 'exitPending' ? '收盘达标，待兑现' : '收盘激活跟踪';
    case 'filled': return '成交 ' + num(event.price) + ' × ' + event.qty;
    case 'cancelled': return '撤单';
    case 'expired': return '到期';
    default: return null;
  }
}

export function decisionRows(trace, events, orders, date, selectedTime) {
  const prices = new Map(orders.map(o => [o.time, o]));
  return trace.windows.filter(w => w.time.startsWith(date)).map(row => {
    const active = prices.get(row.time);
    const limits = [['buy', '买'], ['add', '补'], ['sell', '卖']].flatMap(([key, label]) =>
      Number.isFinite(active?.[key]) ? [label + ' ' + num(active[key])] : []);
    const slice = events.slice(row.firstEvent, row.endEvent);
    const plan = sellPlanFor(slice);
    const planned = plan ? num(plan.price) + ' · ' + sellPlanStatus(plan) : '—';
    const facts = slice.map(e => describe(e, row)).filter(Boolean);
    return `<tr${row.time === selectedTime ? ' class="sf-selected"' : ''}><td>${esc(row.start.slice(11, 16))}–${esc(row.time.slice(11, 16))}</td>
      <td>${row.shares} / ${row.sellable}</td><td>${num(row.lastKnown)}</td>
      ${trace.lines.map(line => '<td>' + num(row.levels[line.id]) + '</td>').join('')}
      <td>${num(row.low)}–${num(row.high)}</td><td>${num(row.close)}</td><td class="sell-plan-cell">${esc(planned)}</td><td>${limits.join(' · ') || '—'}</td>
      <td>${esc(row.notes.join(' · '))}${facts.length ? '<strong>' + esc(facts.join(' · ')) + '</strong>' : ''}</td></tr>`;
  }).join('');
}

export function decisionMarkup(trace) {
  return `<button id="decision-open" type="button" popovertarget="decision-panel" title="点选 K 线或成交标记后查看当天的判断">决策明细</button>
    <section id="decision-panel" popover aria-label="逐窗口决策明细">
      <header><b>决策明细</b>
        <button type="button" id="decision-prev" aria-label="上一交易日">‹</button>
        <input id="decision-date" aria-label="决策日期" type="date">
        <button type="button" id="decision-next" aria-label="下一交易日">›</button>
        <button type="button" popovertarget="decision-panel" popovertargetaction="hide">关闭</button>
      </header>
      <p>每行按窗口开始时的持仓和已知价判断，收盘与撮合结果在窗口结束后记录。价格单位为元，横杠表示不适用。</p>
      <div><table><thead><tr><th>窗口</th><th>持有 / 可卖</th><th>已知价</th>
      ${trace.lines.map(l => '<th title="' + esc(l.description) + '">' + esc(l.label) + '</th>').join('')}
      <th>最低–最高</th><th>收盘</th><th>计划卖价 / 受理状态</th><th>有效限价</th><th>条件与结果</th></tr></thead><tbody></tbody></table></div>
    </section>`;
}

export function mountDecisionDetails({ decisionTrace: trace, priceWindows, events }, onDay) {
  const panel = document.querySelector('#decision-panel');
  if (!panel) return;
  const dates = [...new Set(trace.windows.map(w => w.time.slice(0, 10)))];
  const input = panel.querySelector('#decision-date');
  const prev = panel.querySelector('#decision-prev');
  const next = panel.querySelector('#decision-next');
  const button = document.querySelector('#decision-open');
  input.min = dates[0];
  input.max = dates.at(-1);
  let index;
  const select = stamp => {
    const date = stamp?.slice(0, 10);
    const i = dates.indexOf(date);
    if (i < 0) { input.value = dates[index]; return; }
    index = i;
    input.value = date;
    prev.disabled = !i;
    next.disabled = i === dates.length - 1;
    button.textContent = date.slice(5) + ' 决策明细';
    panel.querySelector('tbody').innerHTML = decisionRows(trace, events, priceWindows, date, stamp);
  };
  function changeDay(date) {
    select(date);
    if (dates[index] === date) onDay?.(date);
  }
  prev.onclick = () => changeDay(dates[index - 1]);
  next.onclick = () => changeDay(dates[index + 1]);
  input.onchange = () => changeDay(input.value);
  select(dates.at(-1));
  return select;
}
