// 查询按页面发起。旧响应不能覆盖新选择，回放与普通行情不访问个人台账。
export function createWorkspaceController({ api, state, actions }) {
  let revision = 0;
  return async function refresh(bootstrap = false) {
    const current = ++revision;
    if (bootstrap) {
      const [boot, schemes] = await Promise.all([
        api.bootstrap(state.strategyView), api.strategies().catch(error => ({ error: error.message })),
      ]);
      if (current !== revision) return false;
      actions.applySchemes(schemes);
      actions.applyBootstrap(boot, []);
    }
    const { page, timeframe, strategyView: run } = state;
    if (page === 'overview' && run) {
      const [replay, candles] = await Promise.all([
        api.strategyTrades(run), api.candles({ timeframe, run }),
      ]);
      if (current !== revision) return false;
      actions.applyReplay(replay, candles);
    } else if (page === 'ledger' || (page === 'overview' && state.showForecast && timeframe !== '1d')) {
      const [catalog, analysis] = await Promise.all([
        api.experiments(), api.experiment({
          experiment: state.experiment, method: state.method, from: state.rangeFrom,
          to: state.rangeTo, matched: state.matched ? '1' : '0',
        }),
      ]);
      if (current !== revision) return false;
      const targets = analysis.rows.filter(r => r.actual !== null).map(r => r.target.slice(0, 10));
      const until = [state.rangeTo, ...targets].sort().at(-1);
      const candles = page === 'ledger' ? null : await api.candles({ timeframe, from: state.rangeFrom, until });
      if (current !== revision) return false;
      actions.applyAnalysis(analysis, candles, catalog.experiments);
    } else if (page === 'overview') {
      const candles = await api.candles({ timeframe, from: state.boot.firstDate, until: state.boot.snapshotDate });
      if (current !== revision) return false;
      actions.applyReplay(null, candles);
    }
    return true;
  };
}
