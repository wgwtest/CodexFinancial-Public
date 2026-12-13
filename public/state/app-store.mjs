// 前端状态 Store：页面状态、请求结果与 DTO 缓存的唯一所有者。
// 视图和图表只读取状态并调用 action，不直接修改共享对象。
const PAGE_SIZE = 50;
import { DEFAULT_CAPITAL } from '../../contracts/run-request.mjs';

/**
 * @param {object} initial 初始状态
 */
export function createAppStore(initial) {
  const state = { backtestCapital: String(DEFAULT_CAPITAL), ...initial };
  const listeners = new Set();

  /**
   * @param {object} changes 状态变更
   * @param {object} [options]
   * @param {boolean} [options.silent] 只写入状态，不通知
   * @param {boolean} [options.reload] 变更影响接口查询，通知时需要重新取数
   */
  const patch = (changes, { silent = false, reload = false } = {}) => {
    Object.assign(state, changes);
    if (!silent) for (const listener of listeners) listener(state, { reload });
  };

  const actions = {
    /** 写入引导数据与试验目录。 */
    applyBootstrap(boot, catalog) {
      const active = state.schemes?.strategies?.find(strategy => strategy.active);
      const isActive = run => run.strategy === active?.id && run.version === active?.version;
      const defaultRuns = boot.strategyRuns.filter(run => run.metrics?.capital === DEFAULT_CAPITAL);
      const defaultRun = boot.archiveOnly ? boot.strategyRuns[0] : defaultRuns.find(isActive) ?? defaultRuns[0];
      const selected = state.strategyView ? boot.strategyRuns.find(run => run.id === state.strategyView) : defaultRun;
      const strategyView = selected?.id ?? null;
      patch({
        boot, catalog,
        missingRun: !!state.strategyView && !selected,
        strategyView,
        timeframe: !state.boot && strategyView ? (state.stateWindow ? '30m' : '1d') : state.timeframe,
        backtestCapital: !state.boot && Number.isFinite(selected?.metrics?.capital)
          ? String(selected.metrics.capital) : state.backtestCapital,
        rangeTo: state.rangeTo || boot.snapshotDate,
        rangeFrom: state.rangeTo ? state.rangeFrom : boot.firstDate,
      }, { silent: true });
    },

    /** 写入策略方案目录。 */
    applySchemes(schemes) { patch({ schemes }, { silent: true }); },

    setBacktestForm(fields) { patch(fields, { silent: true }); },

    addBacktestRun(run) {
      const strategyRuns = [run, ...state.boot.strategyRuns.filter(row => row.id !== run.id)];
      patch({ boot: { ...state.boot, strategyRuns, strategyReplay: true } }, { silent: true });
    },

    /** 写入预测分析结果与对应 K 线。 */
    applyAnalysis(analysis, candles, catalog) {
      patch({
        analysis, candles, catalog, tradeReplay: null,
        allRows: analysis.rows, rows: analysis.rows,
        dataset: state.experiment === 'journal' ? 'journal' : state.experiment === 'records' ? 'records' : 'replay',
        date: state.rangeTo,
      }, { silent: true });
    },

    /** 写入成交回放与对应 K 线。 */
    applyReplay(tradeReplay, candles) {
      patch({ tradeReplay, candles }, { silent: true });
    },

    setPage(page) { patch({ page }, { reload: true }); },

    setTimeframe(timeframe) { patch({ timeframe }, { reload: true }); },

    /** 打开回放时，顶栏同步显示该次运行的输入。 */
    openRun(id) {
      const run = state.boot.strategyRuns.find(item => item.id === id);
      if (!run) return;
      const scheme = state.schemes?.strategies?.find(item => item.id === run.strategy && item.version === run.version);
      const capital = run.metrics?.capital;
      patch({
        page: 'overview', strategyView: id,
        timeframe: !state.strategyView && id ? '1d' : state.timeframe,
        focusTradeTime: null, stateWindow: null, showStrategyState: false,
        backtestDirty: false, missingRun: false,
        backtestCapital: Number.isFinite(capital) ? String(capital) : state.backtestCapital,
        backtestStrategyFile: scheme?.file ?? null,
        backtestFrom: run.from,
        backtestTo: run.to,
      }, { reload: true });
    },

    selectMethod(method) { patch({ method, focusForecastId: null, tablePage: 0 }, { reload: true }); },

    /** 切换试验时同步默认方法与共同窗口口径。 */
    selectExperiment(experiment) {
      const selected = state.catalog.find(entry => entry.id === experiment);
      patch({
        experiment,
        method: selected.models.find(model => model.available).id,
        matched: selected.defaultMatched,
        focusForecastId: null,
        tablePage: 0,
      }, { reload: true });
    },

    /** 按预设重设统计区间。 */
    selectRangePreset(preset) {
      const rangeTo = state.boot.snapshotDate;
      const rangeFrom = preset === 'year' ? state.boot.firstDate
        : preset === 'day' ? rangeTo : rangeTo.slice(0, 7) + '-01';
      patch({ rangePreset: preset, rangeTo, rangeFrom, focusForecastId: null, tablePage: 0 }, { reload: true });
    },

    setRange(field, value) {
      patch({ [field]: value, rangePreset: 'custom', focusForecastId: null, tablePage: 0 }, { reload: true });
    },

    setMatched(matched) { patch({ matched, tablePage: 0 }, { reload: true }); },

    /** 翻页只需要重绘当前数据。 */
    setTablePage(tablePage) { patch({ tablePage }); },

    /** 表格页码越界时收回最后一页。 */
    clampTablePage() {
      const pages = Math.max(1, Math.ceil(state.allRows.length / PAGE_SIZE));
      if (state.tablePage > pages - 1) patch({ tablePage: pages - 1 }, { silent: true });
    },

    /** 需要整页重绘的图表视图变化。 */
    setChartView(changes) { patch(changes, { reload: 'showForecast' in changes }); },

    /** 只影响已挂载图表的开关，不触发重绘。 */
    setChartState(changes) { patch(changes, { silent: true }); },

    setFocusForecastId(focusForecastId) { patch({ focusForecastId }, { silent: true }); },

    setFocusTradeTime(focusTradeTime) { patch({ focusTradeTime }, { silent: true }); },

    /** 保存记录后切到本地记录视图。 */
    showRecords() {
      patch({ experiment: 'records', method: 'manual', matched: false, dataset: 'records', page: 'ledger' }, { silent: true });
    },
  };

  return {
    state,
    actions,
    pageSize: PAGE_SIZE,
    /** @param {(state: object, meta: {reload: boolean}) => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
