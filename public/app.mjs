// 前端入口：装配 API 客户端、状态 Store、视图与图表。
// 只有这里绑定 DOM 事件；视图和图表不拼接接口地址，也不直接修改共享状态。
import { createWorkspaceController } from './controllers/workspace.mjs';
import { bindBacktestForm } from './controllers/backtest.mjs';
import { createApiClient } from './api/client.mjs';
import { createAppStore } from './state/app-store.mjs';
import { esc } from './state/format.mjs';
import { shell } from './views/shell.mjs';
import { backtestForm, overview } from './views/overview.mjs';
import { ledger, recordsTable } from './views/ledger.mjs';
import { schemesPage } from './views/schemes.mjs';
import { methodsPage } from './views/methods.mjs';
import { profileMarkup } from './views/strategy-profile.mjs';
import { bindModalKeys, openDetail, openForm, openModal } from './views/dialogs.mjs';
import { chartMarkup, destroyChart, mountChart } from './charts/market-chart.mjs';

const $ = selector => document.querySelector(selector);
const initialQuery = new URLSearchParams(location.search);

const requestedTime = initialQuery.get('stateAt');
const stateWindow = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(requestedTime)
  ? requestedTime.replace('T', ' ') + ':00' : null;
const api = createApiClient(initialQuery.get('symbol') ?? 'DEMO');
const store = createAppStore({
  page: 'overview', dataset: 'replay', experiment: 'five-hour', method: 'zero',
  catalog: [], analysis: null, rangeFrom: '', rangeTo: '', rangePreset: 'year',
  matched: true, tablePage: 0, date: '', timeframe: '1h',
  showMA: false, showForecast: false, showBenchmark: false, showSector: true,
  relativeCompare: false, indexChoice: 'market',
  candles: null, rows: [], bars: [], boot: null, allRows: [],
  strategyView: initialQuery.get('strategy'), tradeReplay: null,
  stateWindow, showStrategyState: Boolean(stateWindow),
  focusForecastId: null, focusTradeTime: null, schemes: null,
});
const { state, actions, pageSize } = store;

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('visible');
  setTimeout(() => element.classList.remove('visible'), 3400);
}

const loadRows = createWorkspaceController({ state, actions, api });

async function refreshView() {
  try {
    if (await loadRows()) render();
  } catch (error) {
    toast(error.message);
  }
}

async function load() {
  if (!await loadRows(true)) return;
  document.title = state.boot.name + ' · TradeLab';
  render();
}

function render() {
  destroyChart();
  actions.clampTablePage();
  const table = () => recordsTable(state, pageSize);
  const body = state.page === 'methods' ? methodsPage(state)
    : state.page === 'schemes' ? schemesPage(state)
      : state.page === 'ledger' ? ledger(state, table())
        : overview(state, chartMarkup(state));
  $('#app').innerHTML = shell(state, body, state.page === 'overview' ? backtestForm(state) : '');
  $('#refresh').onclick = () => load().then(() => toast('已重新读取本地策略文件')).catch(e => toast(e.message));
  $('#new-record').hidden = !!state.boot.archiveOnly;
  $('#new-record').onclick = () => openForm({ state, toast, save: api.createRecord, onSaved: async () => {
    actions.showRecords();
    await load();
  } });
  $('#instrument-select').onchange = e => location.assign(api.instrumentUrl(e.target.value));
  document.querySelectorAll('[data-page]').forEach(el => {
    el.onclick = () => actions.setPage(el.dataset.page);
  });
  bindDashboard();
  mountChart({ state, actions, onForecastDetail: openRecord });
}

function openRecord(id) {
  openDetail(state.allRows.find(r => r.id === id), { save: api.createEvaluation, exportUrl: api.exportUrl(), reload: load, toast });
}

function rememberReplay(id) {
  const url = new URL(location.href);
  url.searchParams.delete('stateAt');
  url.searchParams.set('strategy', id);
  history.replaceState(null, '', url);
}

function openReplay(id) {
  rememberReplay(id);
  actions.openRun(id);
}

function bindDashboard() {
  const form = $('#backtest-form');
  document.querySelectorAll('[data-spec]').forEach(el => {
    el.onclick = () => {
      const file = el.dataset.spec || form?.elements.strategyFile.value;
      const scheme = state.schemes?.strategies.find(s => s.file === file);
      if (scheme) openModal(profileMarkup(scheme));
    };
  });
  if (form) bindBacktestForm(form, { state, actions, api, openReplay, toast });
  document.querySelectorAll('[data-timeframe]').forEach(el => {
    el.onclick = () => actions.setTimeframe(el.dataset.timeframe);
  });
  if ($('#model-select')) $('#model-select').onchange = e => actions.selectMethod(e.target.value);
  document.querySelectorAll('.scheme-grid [data-run]').forEach(el => {
    el.onclick = () => openReplay(el.dataset.run);
  });
  if ($('#experiment-select')) $('#experiment-select').onchange = e => actions.selectExperiment(e.target.value);
  document.querySelectorAll('[data-range]').forEach(el => {
    el.onclick = () => actions.selectRangePreset(el.dataset.range);
  });
  for (const [id, field] of [['range-from', 'rangeFrom'], ['range-to', 'rangeTo']]) {
    if ($('#' + id)) $('#' + id).onchange = e => actions.setRange(field, e.target.value);
  }
  if ($('#matched-windows')) $('#matched-windows').onchange = e => actions.setMatched(e.target.checked);
  document.querySelectorAll('[data-record-id]').forEach(el => {
    const act = () => openRecord(el.dataset.recordId);
    el.onclick = act;
    el.onkeydown = e => { if (e.key === 'Enter') act(); };
  });
  document.querySelectorAll('[data-table-page]').forEach(el => {
    el.onclick = () => {
      actions.setTablePage(Number(el.dataset.tablePage));
      $('.records-disclosure')?.setAttribute('open', '');
    };
  });
}

store.subscribe((_, { reload }) => { if (reload) refreshView(); else render(); });
bindModalKeys();

load().catch(error => {
  $('#app').innerHTML = `<div class="initial"><h1>暂时无法读取交易数据</h1><p>${esc(error.message)}</p><p>请确认本地服务正在运行，再刷新页面。</p></div>`;
});
