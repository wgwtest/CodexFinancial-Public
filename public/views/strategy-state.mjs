import { bindFlow } from './decision-flow.mjs';
// 只读展示。状态名称、分支、价格、计划均来自插件保存的当前快照。
import { sellPlanStatus } from '../state/sell-plan.mjs';
import { esc, num } from '../state/format.mjs';

export function stateToolbar(trace) {
  if (!trace || !trace.windows.length) return '';
  if (!trace.stateGraph) {
    return trace.lines.length ? '<span class="order-trace-note">无状态快照，需重跑</span>' : '';
  }
  if (trace.stateGraph.schema !== 'StrategyStateGraph/v1' || !trace.windows.every(row => row.after)) {
    return '<span class="order-trace-note">状态轨迹不可用</span>';
  }
  return '<label class="state-toggle"><input type="checkbox" id="toggle-state" aria-controls="state-float">策略状态</label>';
}

export function statePanel() {
  return `<aside class="state-float" id="state-float" tabindex="-1" aria-label="策略状态" hidden>
    <div class="sf-head">
      <strong title="拖动标题栏移动，双击复位。也可按 Shift + 方向键移动">
        <i class="sf-grip" aria-hidden="true"></i>策略状态
      </strong>
      <button type="button" data-step="-1" aria-label="上一决策窗口">‹</button>
      <time></time>
      <button type="button" data-step="1" aria-label="下一决策窗口">›</button>
      <button type="button" class="sf-reset" aria-label="浮窗复位" title="回到右上角（Home）">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 4v5h5M3.5 9a6.6 6.6 0 1 1 1.2 5.2"/>
        </svg>
      </button>
      <button type="button" class="sf-close" aria-label="关闭策略状态" title="关闭（Esc）">×</button>
    </div>
    <div class="wf-bar" hidden><button data-flow="yes" type="button">完整流程</button><button type="button" data-flow="no">状态简图</button><small>半小时 · 窗末快照</small></div>
    <div class="sf-content" aria-live="polite"></div>
    <div class="sf-foot">
      <div><span>当前持仓</span><strong data-shares></strong> 股</div>
      <div><span>持仓均价</span><strong data-average></strong><small> 元</small></div>
      <button type="button" aria-label="查看选中窗口决策明细">决策明细 <b>›</b></button>
    </div>
  </aside>`;
}

function node(label, kind, hint = '') {
  return `<span class="sf-node sf-${kind}" title="${esc(hint || label)}">${esc(label)}</span>`;
}

export function stateDiagram(labels, after, branch = 0) {
  const { previous, node: current, reason, plan, loop, next } = after;
  const option = next[branch];
  const loopEdge = loop ? `<span class="sf-loop">
    <svg width="72" height="25" viewBox="0 0 72 25" fill="none" aria-hidden="true">
      <path stroke="currentColor" stroke-width="1.65" stroke-dasharray="4 3" d="M65 0C65 28 7 28 7 4"/>
      <path fill="currentColor" d="M7 0l-4 7h8Z"/>
    </svg>${esc(loop)}</span>` : '';
  const highlight = text => esc(text).replace(/\d+\.\d+/g, v => '<b>' + v + '</b>');
  return `<div class="sf-diagram" role="group" aria-label="状态转移图">
    <div class="sf-captions" aria-hidden="true">
      <span>${previous ? '上一状态' : ''}</span><span class="sf-now">当前状态</span>
      <span>${option ? '可能转入' : ''}</span>
    </div>
    <div class="sf-path">
      ${previous ? node(labels.get(previous), 'past', '上一状态 · ' + labels.get(previous)) +
        '<i class="sf-arrow" aria-label="已发生"></i>' : '<span></span><i></i>'}
      ${node(labels.get(current), 'active')}
      ${option ? '<i class="sf-arrow sf-future" aria-label="条件转移"></i>' +
        node(labels.get(option.to), 'possible', option.condition) : ''}
    </div>
    ${loopEdge}
    ${next.length > 1 ? `<button type="button" class="sf-branch" title="查看其他可能的转移" aria-label="切换可能分支 ${branch+1}/${next.length}">分支 ${branch+1}/${next.length} ›</button>` : ''}
  </div>
  <dl class="sf-why">
    <dt>触发原因</dt><dd>${esc(reason)}</dd>
    <dt>当前计划</dt><dd>${highlight(plan)}</dd>
    ${option ? `<dt>分支条件</dt><dd>${esc(option.condition)}</dd>` : ''}
  </dl>`;
}

export function bindStatePanel(root, graph, { step, close, details, sellPlanAt, workflow }) {
  const bar = root.querySelector('.wf-bar');
  let full = true, big = false;
  const labels = new Map(graph.nodes.map(n => [n.id, n.label]));
  const time = root.querySelector('time'), body = root.querySelector('.sf-content');
  const shares = root.querySelector('[data-shares]');
  const average = root.querySelector('[data-average]');
  const [prev, next] = root.querySelectorAll('[data-step]');
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  root.querySelector('.sf-close').onclick = close;
  root.querySelector('.sf-foot button').onclick = details;
  root.onkeydown = e => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  return (row, index, count) => {
    const { after } = row;
    time.textContent = row.time.slice(5, 16);
    time.dateTime = row.time.replace(' ', 'T') + '+08:00';
    time.title = row.time + ' 北京时间 · 半小时收盘后';
    prev.disabled = index === 0;
    next.disabled = index === count - 1;
    shares.textContent = after.shares.toLocaleString('en-US');
    average.textContent = num(after.average);
    average.nextElementSibling.hidden = after.average == null;
    const flow = workflow?.schema==='DecisionFlow/v1' && workflow.rows[row.time];
    bar.hidden = !flow;
    const show = branch => {
      const visible = !!flow && full;
      if (flow) {
        root.classList.toggle('wf-open', visible);
        root.classList.toggle('wf-big', big);
        for (const el of bar.querySelectorAll('button')) {
          el.setAttribute('aria-pressed', String((el.dataset.flow === 'yes') === visible));
          el.onclick = () => { full = el.dataset.flow === 'yes'; show(0); };
        }
      }
      const plan = sellPlanAt?.(row.time);
      body.innerHTML = (visible ? '<div class="wf-flow"></div><dl class="sf-why"><dt>当前计划</dt><dd>'+esc(after.plan)+'</dd></dl>'
        : stateDiagram(labels, after, branch)) + (plan ?
        `<div class="sf-sale"><span>卖出计划 <b>${num(plan.price)}</b> 元</span>
          <span>${esc(plan.stamp.slice(11, 16))} · ${esc(sellPlanStatus(plan))}</span></div>` : '');
      if(visible) bindFlow(body.querySelector('.wf-flow'),flow,big,value=>{
        big=value;
        root.classList.toggle('wf-big',big);
      });
      const button = body.querySelector('.sf-branch');
      if (button) button.onclick = () => {
        show((branch + 1) % after.next.length);
        body.querySelector('.sf-branch').focus({ preventScroll: true });
      };
    };
    show(0);
    root.scrollTop = 0;
  };
}
