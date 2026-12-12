// 前端 API 客户端：统一处理接口地址、查询参数、错误与 JSON 解析。
// 视图和图表只调用这里的函数，不拼接接口地址。
export function createApiClient(symbol) {
  function url(route, params) {
    const target = new URL(route, location.origin);
    target.searchParams.set('symbol', symbol);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== null && value !== undefined) target.searchParams.set(key, value);
    }
    return target;
  }

  async function requestJson(route, { params, method = 'GET', body } = {}) {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url(route, params), options);
    const payload = await response.json();
    if (!response.ok) throw Error(payload.error || '请求失败');
    return payload;
  }

  return {
    symbol,
    bootstrap: run => requestJson('/api/bootstrap', { params: { run } }),
    strategies: () => requestJson('/api/strategies'),
    experiments: () => requestJson('/api/experiments'),
    experiment: query => requestJson('/api/experiment', { params: query }),
    strategyTrades: run => requestJson('/api/strategy-trades', { params: { run } }),
    runBacktest: command => requestJson('/api/backtests', { method: 'POST', body: command }),
    candles: query => requestJson('/api/candles', { params: query }),
    createRecord: command => requestJson('/api/records', { method: 'POST', body: command }),
    createEvaluation: command => requestJson('/api/evaluations', { method: 'POST', body: command }),
    /** 导出地址：浏览器直接下载，不经过 fetch。 */
    exportUrl: () => url('/api/export').href,
    /** 切换证券后的页面地址。 */
    instrumentUrl: next => {
      const target = url('/');
      if (next === 'DEMO') target.searchParams.delete('symbol');
      else target.searchParams.set('symbol', next);
      return target;
    },
  };
}
