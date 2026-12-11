// 前端入口：装配 API 客户端、状态 Store、视图与图表。
// 只有这里绑定 DOM 事件；视图和图表不拼接接口地址，也不直接修改共享状态。
import { createApiClient } from './api/client.mjs';
import { createAppStore } from './state/app-store.mjs';
import { esc } from './state/format.mjs';
import { shell } from './views/shell.mjs';
import { overview } from './views/overview.mjs';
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
  showMA: false, showForecast: true, showBenchmark: true, showSector: true,
  relativeCompare: false, indexChoice: 'market',
  candles: null, rows: [], bars: [], boot: null, allRows: [],
  strategyView: initialQuery.get('strategy') ?? '', tradeReplay: null,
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
  actions.applyBootstrap(boot, catalog.experiments);
  actions.applySchemes(schemes);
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
        : overview(state, chartMarkup(state), state.strategyView ? '' : table());
  $('#app').innerHTML = shell(state, body);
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

function bindDashboard() {
  document.querySelectorAll('[data-timeframe]').forEach(el => {
    el.onclick = () => actions.setTimeframe(el.dataset.timeframe);
  });
  if ($('#strategy-trade-select')) {
    $('#strategy-trade-select').onchange = e => {
      const next = e.target.value;
      if (next && !state.boot.strategyRuns.some(run => run.id === next)) return;
      actions.selectStrategyView(next);
      const url = new URL(location.href);
      if (next) url.searchParams.set('strategy', next);
      else url.searchParams.delete('strategy');
      history.replaceState(null, '', url);
    };
  }
  if ($('#model-select')) $('#model-select').onchange = e => actions.selectMethod(e.target.value);
  document.querySelectorAll('.scheme-grid [data-run]').forEach(el => {
    el.onclick = () => {
      const url = new URL(location.href);
      url.searchParams.set('strategy', el.dataset.run);
      history.replaceState(null, '', url);
      actions.openRun(el.dataset.run);
    };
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
