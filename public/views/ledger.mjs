// 预测台账视图：分页表格与台账页布局。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
import { direction, esc, num, result } from '../state/format.mjs';
import { datasetControls, paperResult, performance } from './overview.mjs';

/**
 * @param {object} state 页面状态
 * @param {number} pageSize 每页条数
 */
export function recordsTable(state, pageSize) {
  const total = state.allRows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(state.tablePage, pages - 1);
  const rows = state.allRows.slice(page * pageSize, (page + 1) * pageSize).map(r =>
    `<tr data-record-id="${esc(r.id)}" tabindex="0" role="button"><td class="mono">${esc(r.origin.slice(5, 16))}</td><td class="mono">${esc(r.target.slice(5, 16))}</td><td>${direction(r)}</td><td class="mono">${num(r.point, 3)}</td><td class="mono">${num(r.actual)}</td><td class="mono">${num(r.error === null ? null : r.error * 100)}</td><td>${result(r)}</td></tr>`).join('');
  return `<section class="panel table-panel"><header class="panel-header"><h2>逐次预测台账</h2><span class="badge replay">${total}条 · 每页${pageSize}条</span></header><div class="table-wrap"><table><thead><tr><th>输入截点</th><th>目标时刻</th><th>方向</th><th>预测价</th><th>实际价</th><th>误差/分</th><th>评价</th></tr></thead><tbody>${rows}</tbody></table></div><div class="table-footer"><span>原预测不覆盖；行情回放与本地记录分开。</span><div><button class="table-pager" data-table-page="${page - 1}" ${page === 0 ? 'disabled' : ''}>上一页</button> ${page + 1} / ${pages} <button class="table-pager" data-table-page="${page + 1}" ${page >= pages - 1 ? 'disabled' : ''}>下一页</button></div></div></section>`;
}

export function ledger(state, table) {
  return `${datasetControls(state)}${performance(state)}${paperResult(state)}${table}`;
}
