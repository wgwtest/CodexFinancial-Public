// 弹窗视图：记录预测与查看详情。
// 提交通过 API 客户端完成，状态变化通过 store action 完成。
import { direction, esc, icon, num, result } from '../state/format.mjs';

let container = null;

export function closeModal() {
  container?.remove();
  container = null;
  document.querySelector('#new-record')?.focus();
}

function openModal(content) {
  closeModal();
  container = document.createElement('div');
  container.className = 'modal-backdrop';
  container.id = 'modal';
  container.innerHTML = `<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">${content}</section>`;
  document.body.append(container);
  container.addEventListener('click', e => { if (e.target === container) closeModal(); });
  container.querySelector('[data-close]')?.addEventListener('click', closeModal);
  container.querySelector('input,button,textarea')?.focus();
}

/** 弹窗内焦点循环与 Esc 关闭。 */
export function bindModalKeys() {
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
    if (e.key !== 'Tab' || !container) return;
    const focus = [...container.querySelectorAll('button,input,textarea,select,a[href]')].filter(x => !x.disabled);
    if (!focus.length) return;
    if (e.shiftKey && document.activeElement === focus[0]) { e.preventDefault(); focus.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === focus.at(-1)) { e.preventDefault(); focus[0].focus(); }
  });
}

/**
 * 打开记录预测表单。
 * @param {object} deps
 * @param {object} deps.state 页面状态
 * @param {object} deps.api API 客户端
 * @param {object} deps.actions store action
 * @param {() => Promise<void>} deps.reload 重新读取全部数据
 * @param {(message: string) => void} deps.toast 提示
 */
export function openForm({ state, api, actions, reload, toast }) {
  const origin = state.boot.quote.asOf.replace(' ', 'T').slice(0, 16);
  openModal(`<header><h2 id="dialog-title">记录一份预测</h2><button class="icon-button" data-close aria-label="关闭">${icon('close')}</button></header><p class="dialog-sub">人工录入研究判断，不会运行模型。服务器保存实际记录时间；过去的目标会明确标为历史补录。</p><form id="forecast-form"><label class="field">记录方法<select name="method"><option value="manual">人工研究 · 记录 v1</option><option disabled>FinCast · 尚未接入</option><option disabled>Qlib + LightGBM · 尚未接入</option></select></label><div class="form-grid"><label class="field">输入数据截点（北京时间）<input type="datetime-local" name="origin" value="${origin}" required></label><label class="field">预测目标（北京时间）<input type="datetime-local" name="target" required></label></div><div class="form-grid"><label class="field">基准价格 / 元<input type="number" name="baseline" step="0.01" min="0.01" value="${state.boot.quote.price}" required></label><label class="field">方向判断<select name="direction"><option value="1">偏涨</option><option value="-1">偏跌</option><option value="0">持平</option></select></label></div><label class="field">预测终点价格 / 元（可选）<input type="number" name="point" step="0.001" min="0.001" placeholder="不填则只评分方向"></label><div class="form-grid"><label class="field">终点区间下限（可选）<input name="low" type="number" step="0.001" min="0.001"></label><label class="field">终点区间上限（可选）<input name="high" type="number" step="0.001" min="0.001"></label></div><label class="field">判断依据<textarea name="basis" placeholder="为什么判断下一阶段偏涨或偏跌？哪些变化会推翻判断？" required maxlength="4000"></textarea></label><label class="field">输入数据来源<input name="source" placeholder="行情来源、截图时间或文件名" required maxlength="500"><small>预填基准价来自 ${esc(state.boot.quote.asOf)} · ${esc(state.boot.quote.source)}。</small></label><div id="form-error" class="form-error" role="alert"></div><div class="dialog-actions"><button class="secondary" type="button" id="cancel-form">取消</button><button class="primary" type="submit">保存研究记录 ${icon('arrow')}</button></div></form>`);
  document.querySelector('#cancel-form').onclick = closeModal;
  document.querySelector('#forecast-form').onsubmit = async e => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    const value = name => f.get(name) === '' ? null : Number(f.get(name));
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const saved = await api.createRecord({
        method: 'manual', origin: f.get('origin'), target: f.get('target'),
        baseline: value('baseline'), direction: value('direction'),
        point: value('point'), low: value('low'), high: value('high'),
        basis: f.get('basis'), source: f.get('source'),
      });
      closeModal();
      actions.showRecords();
      await reload();
      toast(saved.retrospective ? '已保存为历史补录，未计作事前预测' : '预测已保存到本地记录');
    } catch (error) {
      document.querySelector('#form-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

/**
 * 打开单条记录详情；本地记录且尚未评价时提供追加真实结果表单。
 * @param {object} record 记录行
 * @param {object} deps 同 openForm
 */
export function openDetail(record, { api, reload, toast }) {
  if (!record) return;
  const r = record;
  const basis = Array.isArray(r.basis) ? r.basis : [r.basis];
  const values = [['输入截点', r.origin], ['目标时刻', r.target], ['基准价格', num(r.baseline)],
    ['预测终点', num(r.point, 3)], ['实际终点', num(r.actual)], ['价格误差 / 分', num(r.error === null ? null : r.error * 100, 2)]]
    .map(([k, v]) => `<div>${k}<b style="font-size:${k.includes('时刻') || k.includes('截点') ? '13' : '23'}px">${esc(v)}</b></div>`).join('');
  const issued = r.issued
    ? (r.cohort === 'records' ? '实际记录时间：' : '生成时间（非送达核验）：') + esc(r.issued)
    : '事后回放，未声称在历史时刻发布';
  const evaluation = r.cohort === 'records' && r.actual === null
    ? '<form id="evaluation-form"><h3 style="font-size:12px;margin-top:25px">到期后追加真实结果</h3><label class="field">实际终点价格<input name="actual" type="number" step="0.01" min="0.01" required></label><label class="field">实际价格来源<input name="source" required maxlength="500" placeholder="来源与报价时间"></label><div id="evaluation-error" class="form-error" role="alert"></div><button class="primary" type="submit">保存结果并评分</button></form>'
    : '';
  openModal(`<header><h2 id="dialog-title">预测记录详情</h2><button class="icon-button" data-close aria-label="关闭详情">${icon('close')}</button></header><p class="dialog-sub">${esc(r.source)} · ${esc(r.methodName)}</p><div class="detail-id">${esc(r.id)}</div><div class="detail-values">${values}</div><div>${direction(r)} &nbsp; ${result(r)}</div><p class="detail-caption">终点区间：${num(r.low, 3)} — ${num(r.high, 3)} 元<br>${esc(r.intervalType ?? '未提供')}<br>${issued}</p><h3 style="font-size:12px">判断依据与数据边界</h3><ul class="detail-basis">${basis.map(x => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>${evaluation}<div class="dialog-actions"><a class="secondary" href="${esc(api.exportUrl())}" download>导出界面新增记录</a><button class="primary" id="close-detail">关闭详情</button></div>`);
  document.querySelector('#close-detail').onclick = closeModal;
  const form = document.querySelector('#evaluation-form');
  if (!form) return;
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api.createEvaluation({ forecastId: r.id, actual: Number(f.get('actual')), source: f.get('source') });
      closeModal();
      await reload();
      toast('真实结果已追加，原预测保持不变');
    } catch (error) {
      document.querySelector('#evaluation-error').textContent = error.message;
    }
  };
}
