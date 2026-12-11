// 前端入口：装配 API 客户端、状态 Store、视图与图表。
// 只有这里绑定 DOM 事件；视图和图表不拼接接口地址，也不直接修改共享状态。
import { createApiClient } from './api/client.mjs';
import { createAppStore } from './state/app-store.mjs';
import { esc } from './state/format.mjs';
import { shell } from './views/shell.mjs';
import { backtestForm, overview } from './views/overview.mjs';
import { ledger, recordsTable } from './views/ledger.mjs';
import { schemesPage } from './views/schemes.mjs';
import { methodsPage } from './views/methods.mjs';
import { bindModalKeys, openDetail, openForm } from './views/dialogs.mjs';
import { chartMarkup, destroyChart, mountChart } from './charts/market-chart.mjs';

const $ = selector => document.querySelector(selector);
const initialQuery = new URLSearchParams(location.search);

const api = createApiClient(initialQuery.get('symbol') ?? 'DEMO');
const store = createAppStore({
  page: 'overview', dataset: 'replay', experiment: 'five-hour', method: 'zero',
  catalog: [], analysis: null, rangeFrom: '2026-01-01', rangeTo: '', rangePreset: 'year',
  matched: true, tablePage: 0, date: '', timeframe: '1h',
  showMA: false, showForecast: false, showBenchmark: true, showSector: true,
  relativeCompare: false, indexChoice: 'market',
  candles: null, rows: [], bars: [], boot: null, allRows: [],
  strategyView: initialQuery.get('strategy'), tradeReplay: null,
  focusForecastId: null, focusTradeTime: null, schemes: null,
});
const { state, actions, pageSize } = store;

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('visible');
  setTimeout(() => element.classList.remove('visible'), 3400);
}

let loadGeneration = 0;

async function loadRows() {
  const generation = ++loadGeneration;
  if (state.page === 'overview' && state.strategyView) {
    const replay = await api.strategyTrades(state.strategyView);
    const candles = await api.candles({
      timeframe: state.timeframe, from: replay.from, until: replay.to, run: state.strategyView,
    });
    if (generation !== loadGeneration) return false;
    actions.applyReplay(replay, candles);
    return true;
  }
  const analysis = await api.experiment({
    experiment: state.experiment, method: state.method,
    from: state.rangeFrom, to: state.rangeTo, matched: state.matched ? '1' : '0',
  });
  const targets = analysis.rows
    .filter(r => r.actual !== null && /^\d{4}-\d{2}-\d{2}/.test(r.target))
    .map(r => r.target.slice(0, 10));
  const until = [state.rangeTo, ...targets].sort().at(-1);
  const candles = await api.candles({ timeframe: state.timeframe, from: state.rangeFrom, until });
  if (generation !== loadGeneration) return false;
  actions.applyAnalysis(analysis, candles);
  return true;
}

async function refreshView() {
  try {
    if (await loadRows()) render();
  } catch (error) {
    toast(error.message);
  }
}

async function load() {
  // 方案目录读取失败不阻断其余页面：失败原因留在方案页上显示。
  const [boot, catalog, schemes] = await Promise.all([
    api.bootstrap(), api.experiments(), api.strategies().catch(error => ({ error: error.message })),
  ]);
  actions.applySchemes(schemes);
  actions.applyBootstrap(boot, catalog.experiments);
  document.title = state.boot.name + ' · TradeLab';
  if (await loadRows()) render();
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
  $('#new-record').onclick = () => openForm({ state, api, actions, reload: load, toast });
  $('#instrument-select').onchange = e => location.assign(api.instrumentUrl(e.target.value));
  document.querySelectorAll('[data-page]').forEach(el => {
    el.onclick = () => actions.setPage(el.dataset.page);
  });
  bindDashboard();
  mountChart({ state, actions, onForecastDetail: openRecord });
}

function openRecord(id) {
  openDetail(state.allRows.find(r => r.id === id), { api, reload: load, toast });
}

function rememberReplay(id) {
  const url = new URL(location.href);
  url.searchParams.set('strategy', id);
  history.replaceState(null, '', url);
}

function openReplay(id) {
  rememberReplay(id);
  actions.openRun(id);
}

function bindBacktestForm(form) {
  const names = { strategyFile: 'backtestStrategyFile', capital: 'backtestCapital', from: 'backtestFrom', to: 'backtestTo' };
  const button = form.querySelector('[type="submit"]');
  const busy = value => {
    actions.setBacktestForm({ backtestPending: value });
    const activeButton = $('#backtest-form [type="submit"]');
    if (!activeButton) return;
    activeButton.disabled = value;
    activeButton.setAttribute('aria-busy', String(value));
    activeButton.textContent = value ? '正在回测…' : '运行回测';
  };
  form.oninput = e => {
    const field = names[e.target.name];
    if (field) actions.setBacktestForm({ [field]: e.target.value });
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (button.disabled || state.backtestPending) return;
    const data = new FormData(form);
    const command = {
      strategyFile: data.get('strategyFile'), capital: Number(data.get('capital')),
      from: data.get('from') || undefined, to: data.get('to') || undefined,
    };
    busy(true);
    try {
      const run = await api.runBacktest(command);
      actions.addBacktestRun(run);
      openReplay(run.id);
    } catch (error) {
      toast(error.message);
    } finally {
      busy(false);
    }
  };
}

function bindDashboard() {
  const form = $('#backtest-form');
  if (form) bindBacktestForm(form);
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
