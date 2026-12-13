import { replayQuality } from '../views/replay-quality.mjs';
// 行情图表：K 线、对照指数、预测叠加与成交回放。
// 只读取状态；视图开关通过 store action 记录，不拼接接口地址。
import { createChart, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, CrosshairMode } from '/vendor/charts.mjs';
import { comparisonWindow } from './market-comparison.mjs';
import { mountTradeOverlay, tradeReadoutMarkup } from './trade-overlay.mjs';
import { stateToolbar, statePanel } from '../views/strategy-state.mjs';
import { bindPanelPosition } from '../controllers/panel-position.mjs';
import { bindStateSelection } from '../controllers/state-selection.mjs';
import { attachStateMarker, revealState } from './state-marker.mjs';
import { mountOrderPrices, orderPriceControls } from './order-prices.mjs';
import { esc } from '../state/format.mjs';

let chart = null, observer = null, releasePanel = null;

const price = v => typeof v === 'number' ? v.toFixed(2) : '—';
const stamp = t => Date.parse(t.replace(' ', 'T') + '+08:00') / 1000;
const fullTime = t => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(Number(t) * 1000));
const volume = v => v >= 1e8 ? (v / 1e8).toFixed(2) + '亿股' : (v / 1e4).toFixed(2) + '万股';

export function destroyChart() {
  releasePanel?.();
  releasePanel = null;
  observer?.disconnect();
  observer = null;
  chart?.remove();
  chart = null;
}

const comparisons = state => state.allRows
  .filter(r => /^\d{4}-\d{2}-\d{2}/.test(r.target) && typeof r.actual === 'number')
  .sort((a, b) => a.target.localeCompare(b.target) || a.origin.localeCompare(b.origin));

const focusRow = state => comparisons(state).find(r => r.id === state.focusForecastId)
  ?? comparisons(state).find(r => r.origin.startsWith(state.date))
  ?? comparisons(state)[0] ?? null;

function comparisonValues(r) {
  if (!r) return '<span class="compare-empty">无可对照终点</span>';
  const point = typeof r.point === 'number' ? r.point.toFixed(3)
    : ({ 1: '偏涨（无点位）', '-1': '偏跌（无点位）', 0: '持平（无点位）' }[r.direction] ?? '仅方向');
  const actual = typeof r.actual === 'number' ? r.actual.toFixed(3) : '尚未到期';
  const error = typeof r.error === 'number' ? (r.error * 100).toFixed(2) : '—';
  return `<span class="compact-forecast" title="${esc(r.methodName)} · ${esc(r.source)}"><i class="forecast-dot"></i>预测 <b>${point}</b></span><span class="compact-actual"><i class="actual-dot"></i>实际 <b>${actual}</b></span><span class="compact-error">误差 <b>${error}</b> 分</span>`;
}

export function chartMarkup(state) {
  const replay = Boolean(state.strategyView && state.tradeReplay);
  const focus = replay ? null : focusRow(state);
  const daily = state.timeframe === '1d';
  const relative = state.relativeCompare === true;
  const marketName = state.boot.synthetic ? '示例大盘' : '上证指数';
  const indexName = state.indexChoice === 'market' ? marketName : '示例板块';
  const showForecastControls = !daily && !replay && state.showForecast;
  const replayClose = replay ? state.candles?.rows?.at(-1) : null;
  const timeframes = [['1d', '日线'], ['1h', '小时线'], ['30m', '30分钟']].map(([v, t]) =>
    `<button data-timeframe="${v}" class="${state.timeframe === v ? 'active' : ''}">${t}</button>`).join('');
  const indexChoice = relative ? '' :
    `<select id="index-choice" aria-label="左轴对照指数"><option value="sector" ${state.boot.synthetic ? '' : 'disabled'} ${state.indexChoice !== 'market' ? 'selected' : ''}>示例板块</option><option value="market" ${state.indexChoice === 'market' ? 'selected' : ''}>示例大盘</option></select>`;
  const sectorToggle = relative
    ? `<label><input type="checkbox" id="toggle-sector" ${state.showSector !== false ? 'checked' : ''}>示例板块</label>` : '';
  const latestLabel = replay ? '回放收盘价' : state.boot?.quote?.live ? '最新价' : '最新收盘价';
  return `<div class="market-toolbar"><div class="timeframes" role="group" aria-label="K线周期">${timeframes}</div><div class="indicator-options"><label><input type="checkbox" id="toggle-relative" ${relative ? 'checked' : ''}>百分比对比（切换刻度）</label>${indexChoice}<label><input type="checkbox" id="toggle-benchmark" ${state.showBenchmark !== false ? 'checked' : ''}>${relative ? marketName : '对照指数'}</label>${sectorToggle}<label title="历史价格均线，不是预测"><input type="checkbox" id="toggle-ma" ${state.showMA ? 'checked' : ''}>均线</label><label ${replay ? 'hidden' : ''} title="日线不叠加小时预测"><input type="checkbox" id="toggle-forecast" ${state.showForecast ? 'checked' : ''} ${daily ? 'disabled' : ''}>预测对照</label>${replay ? stateToolbar(state.tradeReplay.decisionTrace) : ''}<button class="chart-reset" id="reset-chart">重置视野</button></div></div>
 ${replay ? '' : `<div class="explicit-legend" aria-label="图表说明"><span><i class="candle-key"></i><b>${esc(state.boot.name)} K线 · ${relative ? '涨跌幅 %' : '右轴 / 元'}</b></span><span class="benchmark-legend"><i class="${!relative && state.indexChoice !== 'market' ? 'sector-key' : 'benchmark-key'}"></i><b>${relative ? '示例大盘' : indexName + ' · 左轴 / 点'}</b></span>${relative ? '<span class="sector-legend"><i class="sector-key"></i><b>示例板块</b></span>' : ''}<span id="relationship-summary"></span>${showForecastControls ? '<span><i class="forecast-key"></i><b>预测价</b></span><span><i class="actual-line-key"></i><b>实际终点</b></span>' : ''}</div>`}
 <div class="comparison-panel" ${showForecastControls ? '' : 'hidden'}><div class="comparison-head"><button id="compare-prev" aria-label="上一条预测">‹</button><span id="compare-position"></span><button id="compare-next" aria-label="下一条预测">›</button></div><div id="compare-values" class="compare-values">${comparisonValues(focus)}</div><button id="compare-details" class="compact-details" ${focus ? '' : 'disabled'}>单笔详情</button></div>
 ${replay ? tradeReadoutMarkup(orderPriceControls(state)) : ''}
 <div class="chart-latest-price" aria-label="最新行情价格">${latestLabel} <strong>${price(replay ? replayClose?.close : state.boot?.quote?.price)}</strong> 元 <small>${esc(replay ? replayClose?.time : state.boot?.quote?.asOf ?? '')} 北京时间 · ${replay ? esc(state.tradeReplay.source) : esc(state.boot.quote.source)}</small>${replay ? replayQuality(state.tradeReplay) : ''}</div><div class="ohlc-strip" id="ohlc-values">正在读取K线…</div>${replay ? '<div class="sf-stage">' : ''}<div id="market-chart" class="candle-chart" role="img" aria-label="${esc(state.boot.name)} ${state.timeframe}蜡烛图，右轴为股价元；对照指数使用左轴点数${replay ? '；标记显示模拟买入、补仓和卖出' : showForecastControls ? '；橙色虚线为预测，蓝色圆点为实际终点' : ''}"></div>${replay ? statePanel() + '</div>' : ''}<div class="market-chart-bottom"><span id="candle-provenance">K线 · 北京时间 · 不复权</span><a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">TradingView Lightweight Charts™</a></div>`;
}

/**
 * 挂载图表。
 * @param {object} options
 * @param {object} options.state 页面状态
 * @param {object} options.actions store action
 * @param {(id: string) => void} options.onForecastDetail 打开单笔详情
 */
export function mountChart({ state, actions, onForecastDetail }) {
  destroyChart();
  const el = document.querySelector('#market-chart');
  if (!el) return;
  const rows = state.candles?.rows ?? [];
  const relative = state.relativeCompare === true;
  const market = state.candles?.benchmark, sectorData = state.candles?.sector;
  const common = comparisonWindow(rows, market?.rows ?? [], sectorData?.rows ?? []);
  const value = v => relative ? (v / common.base.stock - 1) * 100 : v;
  const displayFormat = relative
    ? { type: 'custom', formatter: v => v.toFixed(2) + '%', minMove: .01 }
    : { type: 'price', precision: 2, minMove: .01 };
  const selectedIndex = state.indexChoice === 'market' ? market : sectorData;
  const indexColor = state.indexChoice === 'market' ? '#7853af' : '#bd3588';
  const relativeToggle = document.querySelector('#toggle-relative');
  if (!rows.length) {
    el.innerHTML = '<div class="empty">该时间段没有可读取的K线</div>';
    relativeToggle.onchange = e => actions.setChartView({ relativeCompare: e.target.checked });
    return;
  }
  const daily = state.timeframe === '1d', focus = focusRow(state);
  el.setAttribute('aria-label', relative ? '同起点涨跌幅，共用百分比刻度'
    : state.boot.name + '股价右轴元，' + (selectedIndex?.name ?? '对照指数') + '左轴点');
  const summary = document.querySelector('#relationship-summary');
  if (summary) {
    summary.textContent = (relative ? '比较基准 ' + common.referenceTime.slice(5, 16) + ' · ' : '') +
      (common.start ? '共同区间相关：上证 ' + (common.marketCorrelation?.toFixed(2) ?? '—') +
        ' / 软件 ' + (common.sectorCorrelation?.toFixed(2) ?? '—') + ' · ' + common.intervals + '段'
        : '该范围暂无三者共同数据，保留已有走势');
    summary.title = '全部历史保留，涨跌幅统一按标注时刻归零；基准之前也显示。相关系数只用三者共同已完成K线，不代表预测能力或领先滞后。';
  }
  chart = createChart(el, {
    autoSize: true,
    layout: { background: { type: 'solid', color: '#fffefa' }, textColor: '#778575', fontFamily: 'Consolas, Microsoft YaHei, sans-serif', fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: '#f1f2eb' }, horzLines: { color: '#eef0e7' } },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#8b9c83', labelBackgroundColor: '#35513d' }, horzLine: { color: '#8b9c83', labelBackgroundColor: '#35513d' } },
    leftPriceScale: { visible: !relative && state.showBenchmark !== false && !!selectedIndex?.rows?.length, borderColor: '#d9d0ed', textColor: indexColor, minimumWidth: 72, scaleMargins: { top: .12, bottom: .12 } },
    rightPriceScale: { visible: true, minimumWidth: 80, borderColor: '#e6e9de', scaleMargins: { top: .12, bottom: .12 } },
    timeScale: {
      minBarSpacing: .05, borderColor: '#e6e9de', timeVisible: !daily, secondsVisible: false, rightOffset: 5, barSpacing: 9,
      tickMarkFormatter: (t, type) => { const str = fullTime(t); return daily ? str.slice(5, 10) : (type <= 2 ? str.slice(5, 10) : str.slice(11)); },
    },
    localization: { locale: 'zh-CN', timeFormatter: t => fullTime(t) },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
  });
  const candles = chart.addSeries(CandlestickSeries, {
    priceScaleId: 'right', priceFormat: displayFormat, upColor: '#bf5d50', downColor: '#2b806d',
    borderVisible: false, wickUpColor: '#bf5d50', wickDownColor: '#2b806d',
    priceLineColor: '#35513d', priceLineVisible: true, lastValueVisible: true, title: state.boot.name,
  });
  const bars = rows.map(r => ({ ...r, date: r.time.slice(0, 10), time: stamp(r.time) }));
  candles.setData(bars.map(({ time, open, high, low, close }) => ({ time, open: value(open), high: value(high), low: value(low), close: value(close) })));
  const benchmarkData = relative ? market : selectedIndex;
  const rawIndexRows = (benchmarkData?.rows ?? []).map(r => ({ time: stamp(r.time), value: r.value }));
  const benchmarkRows = relative ? common.marketRows.map(r => ({ time: stamp(r.time), value: r.value })) : rawIndexRows;
  const benchmarkByTime = new Map((market?.rows ?? []).map(r => [stamp(r.time), r.value]));
  const sectorByTime = new Map((sectorData?.rows ?? []).map(r => [stamp(r.time), r.value]));
  const benchmark = chart.addSeries(LineSeries, {
    priceScaleId: relative ? 'right' : 'left', color: relative ? '#7853af' : indexColor, lineWidth: 2,
    title: benchmarkData?.name, priceFormat: relative ? displayFormat : { type: 'price', precision: 2, minMove: .01 },
    visible: state.showBenchmark !== false, lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: true,
  });
  benchmark.setData(benchmarkRows);
  const sector = relative ? chart.addSeries(LineSeries, {
    priceScaleId: 'right', color: '#bd3588', lineWidth: 2, title: '软件', priceFormat: displayFormat,
    visible: state.showSector !== false, lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: true,
  }) : null;
  sector?.setData(common.sectorRows.map(r => ({ time: stamp(r.time), value: r.value })));
  const vols = chart.addSeries(HistogramSeries, {
    color: '#9fb394', priceFormat: { type: 'volume' }, priceScaleId: 'right',
    lastValueVisible: false, priceLineVisible: false,
  }, 1);
  vols.setData(bars.map(r => ({ time: r.time, value: r.volume, color: r.close >= r.open ? '#bf5d5077' : '#2b806d77' })));
  // 多面板下坐标轴可见性必须保持一致。
  chart.panes()[1].setHeight(90);
  chart.panes()[1].priceScale('right').applyOptions({ scaleMargins: { top: .15, bottom: 0 } });
  const mas = [];
  for (const [period, color] of [[5, '#bb974f'], [10, '#6388b0'], [20, '#9e7d9f']]) {
    const series = chart.addSeries(LineSeries, {
      color, priceFormat: displayFormat, lineWidth: 1, priceLineVisible: false,
      lastValueVisible: false, crosshairMarkerVisible: false, visible: state.showMA, title: 'MA' + period,
    });
    series.setData(bars.flatMap((r, i) => i >= period - 1
      ? [{ time: r.time, value: value(bars.slice(i - period + 1, i + 1).reduce((sum, z) => sum + z.close, 0) / period) }] : []));
    mas.push(series);
  }
  if (!daily && !state.strategyView && state.showForecast) {
    const grouped = new Map();
    for (const r of comparisons(state)) {
      if (typeof r.point !== 'number') continue;
      const t = stamp(r.target);
      if (t < bars[0].time || t > bars.at(-1).time) continue;
      if (!grouped.has(r.method)) grouped.set(r.method, []);
      grouped.get(r.method).push(r);
    }
    for (const group of grouped.values()) {
      // 同一目标时刻的重复版本分开成道，不静默保留其中一条。
      const byTarget = new Map();
      for (const r of group) {
        if (!byTarget.has(r.target)) byTarget.set(r.target, []);
        byTarget.get(r.target).push(r);
      }
      const lanes = Math.max(...[...byTarget.values()].map(v => v.length));
      for (let lane = 0; lane < lanes; lane++) {
        const points = [...byTarget].flatMap(([t, rs]) => rs[lane] ? [{ time: stamp(t), value: value(rs[lane].point) }] : [])
          .sort((a, b) => a.time - b.time);
        const series = chart.addSeries(LineSeries, {
          color: '#d77a13', priceFormat: displayFormat, lineWidth: 3, lineStyle: LineStyle.Dashed,
          pointMarkersVisible: comparisons(state).length <= 80, pointMarkersRadius: 4,
          priceLineVisible: false, lastValueVisible: false, visible: state.showForecast,
        });
        series.setData(points);

      }
    }
    const actualPoints = [...new Map(comparisons(state)
      .filter(r => (!focus || r.method === focus.method) && stamp(r.target) >= bars[0].time && stamp(r.target) <= bars.at(-1).time)
      .map(r => [r.target, { time: stamp(r.target), value: value(r.actual) }])).values()].sort((a, b) => a.time - b.time);
    if (actualPoints.length) {
      const actual = chart.addSeries(LineSeries, {
        color: '#2475bd', priceFormat: displayFormat, lineVisible: true, lineStyle: LineStyle.Solid, lineWidth: 2,
        pointMarkersVisible: comparisons(state).length <= 80, pointMarkersRadius: 3,
        priceLineVisible: false, lastValueVisible: false, visible: state.showForecast,
      });
      actual.setData(actualPoints);

    }
  }
  let currentBar = bars.at(-1), pinnedBar = null, selection, syncTrade;
  const orderPrices = state.strategyView ? mountOrderPrices({
    chart, candles, replay: state.tradeReplay, bars, timeframe: state.timeframe,
    stamp, priceValue: value, actions, onDay: date => selection?.day?.(date), onToggle: () => readout(currentBar),
  }) : null;
  const readout = r => {
    currentBar = r;
    document.querySelector('#ohlc-values').innerHTML = `<span class="candle-time">${esc(fullTime(r.time))}</span><span>原价/元 · 开 <b>${price(r.open)}</b></span><span>高 <b>${price(r.high)}</b></span><span>低 <b>${price(r.low)}</b></span><span>收 <b class="${r.close >= r.open ? 'candle-up' : 'candle-down'}">${price(r.close)}</b></span><span>量 <b>${volume(r.volume)}</b></span><span class="benchmark-readout">上证 <b>${price(benchmarkByTime.get(r.time))}</b> 点</span><span class="sector-readout">软件 <b>${price(sectorByTime.get(r.time))}</b> 点</span>${orderPrices?.readout?.(r.time) ?? ''}`;
  };
  readout(bars.at(-1));
  chart.subscribeCrosshairMove(p => {
    if (p.time) {
      const r = bars.find(row => row.time === p.time);
      if (r) readout(r);
    } else readout(pinnedBar ?? bars.at(-1));
  });
  // 隐藏的预测序列会引入额外时间点，因此按时间戳而不是数组下标定位，视野始终停在所选日期。
  const mountedChart = chart;
  if (state.strategyView) {
    const panel = document.querySelector('#toggle-state') && document.querySelector('#state-float');
    let placement;
    if (panel) {
      const scale = mountedChart.timeScale();
      placement = bindPanelPosition(panel, () => ({
        left: mountedChart.priceScale('left').width(),
        right: mountedChart.priceScale('right').width(),
        bottom: scale.height(),
      }), state.statePanelPosition, point => actions.setChartState({ statePanelPosition: point }));
      scale.subscribeSizeChange(placement.layout);
      releasePanel = () => {
        scale.unsubscribeSizeChange(placement.layout);
        placement.destroy();
      };
    }
    selection = bindStateSelection({
      state, actions, bars, stamp, selectDetails: orderPrices?.select, sellPlanAt: orderPrices?.sellPlanAt,
      marker: panel ? attachStateMarker(chart, candles, value) : null,
      reveal: (bar, root, zoom, close) =>
        revealState(mountedChart, bars, bar, root, zoom, candles.priceToCoordinate(value(close))),
      onReadout(item) {
        orderPrices?.focus?.(item?.row.time);
        pinnedBar = item?.bar;
        readout(pinnedBar ?? bars.at(-1));
        syncTrade?.(item?.row.time);
        placement?.layout();
      },
    });
    syncTrade = mountTradeOverlay({ chart, candles, state, actions, bars, stamp, priceValue: value,
      onSelect: selection.trade, onCandle: selection.candle, orderLimit: orderPrices?.atFill });
    if (pinnedBar) syncTrade?.(state.stateWindow);
  }
  const reset = () => mountedChart.timeScale().fitContent();
  reset();
  selection?.restore?.(true);
  document.querySelector('#reset-chart').onclick = reset;
  relativeToggle.onchange = e => actions.setChartView({ relativeCompare: e.target.checked });
  const indexChoice = document.querySelector('#index-choice');
  if (indexChoice) indexChoice.onchange = e => actions.setChartView({ indexChoice: e.target.value });
  const sectorToggle = document.querySelector('#toggle-sector');
  if (sectorToggle) {
    sectorToggle.onchange = e => {
      actions.setChartState({ showSector: e.target.checked });
      sector.applyOptions({ visible: e.target.checked });
      document.querySelector('.sector-legend')?.classList.toggle('benchmark-off', !e.target.checked);
    };
  }
  document.querySelector('.sector-legend')?.classList.toggle('benchmark-off', state.showSector === false);
  const toggleBenchmark = document.querySelector('#toggle-benchmark');
  toggleBenchmark.disabled = !benchmarkRows.length;
  toggleBenchmark.onchange = e => {
    actions.setChartState({ showBenchmark: e.target.checked });
    benchmark.applyOptions({ visible: e.target.checked });
    chart.applyOptions({ leftPriceScale: { visible: !relative && e.target.checked && benchmarkRows.length > 0 } });
    document.querySelector('.benchmark-legend')?.classList.toggle('benchmark-off', !e.target.checked);
  };
  document.querySelector('.benchmark-legend')?.classList.toggle('benchmark-off', state.showBenchmark === false || !benchmarkRows.length);
  document.querySelector('#toggle-ma').onchange = e => {
    actions.setChartState({ showMA: e.target.checked });
    mas.forEach(series => series.applyOptions({ visible: e.target.checked }));
  };
  document.querySelector('#toggle-forecast').onchange = e => actions.setChartView({ showForecast: e.target.checked });
  const records = comparisons(state);
  const selectRecord = r => {
    actions.setFocusForecastId(r?.id);
    const index = records.findIndex(x => x.id === r?.id);
    document.querySelector('#compare-values').innerHTML = comparisonValues(r);
    document.querySelector('#compare-position').textContent = r
      ? `${index + 1}/${records.length} · ${r.origin.slice(5, 16)} → ${r.target.slice(5, 16)}` : '无已评价记录';
    document.querySelector('#compare-prev').disabled = index <= 0;
    document.querySelector('#compare-next').disabled = index < 0 || index >= records.length - 1;
  };
  selectRecord(focus);
  document.querySelector('#compare-prev').onclick = () =>
    selectRecord(records[Math.max(0, records.findIndex(x => x.id === state.focusForecastId) - 1)]);
  document.querySelector('#compare-next').onclick = () =>
    selectRecord(records[Math.min(records.length - 1, records.findIndex(x => x.id === state.focusForecastId) + 1)]);
  chart.subscribeClick(p => {
    if (daily || state.strategyView || !state.showForecast || !p.time || !records.length) return;
    const target = typeof p.time === 'number' ? p.time : 0;
    selectRecord(records.reduce((a, b) =>
      Math.abs(stamp(a.target) - target) <= Math.abs(stamp(b.target) - target) ? a : b));
  });
  document.querySelector('#compare-details').onclick = () => {
    const r = focusRow(state);
    if (r) onForecastDetail(r.id);
  };
  document.querySelector('#candle-provenance').textContent =
    `${state.candles.source} · ${bars.length}根 · ${rows[0].time} 至 ${state.candles.asOf} 北京时间` +
    (relative ? ' · 比较基准 ' + common.referenceTime + ' = 0%；保留基准前历史'
      : ' · ' + (benchmarkData?.source ?? '指数缺失') + ' · 左右轴独立缩放');
  let lastWidth = el.clientWidth;
  observer = new ResizeObserver(() => requestAnimationFrame(() => {
    if (chart !== mountedChart || el.clientWidth === lastWidth) return;
    lastWidth = el.clientWidth;
    if (pinnedBar) selection.restore?.();
    else reset();
  }));
  observer.observe(el);
}
