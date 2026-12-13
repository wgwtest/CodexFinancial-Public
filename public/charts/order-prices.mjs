// 决策与委托各自使用独立图层，保留半小时窗口的精确起止。
import { indexSellPlans, sellPlanStatus } from '../state/sell-plan.mjs';
import { drawPriceTags, addSegment } from './exit-tags.mjs';
import { esc } from '../state/format.mjs';
import { decisionMarkup, mountDecisionDetails } from '../views/decision-details.mjs';
import { closes, candleFor, windowCount } from '../state/window-time.mjs';
const types = {
  buy: { label: '买入限价', color: '#155aba' },
  add: { label: '补仓限价', color: '#137c60' },
  sell: { label: '卖出限价', color: '#b5410c' },
};
const colors = { entry: '#155aba', add: '#087858', target: '#8045bb', exit: '#c55208', cost: '#596879' };
const fields = Object.entries(types);
const sellField = [['sellPlan', { label: '计划卖价', color: '#a51556', role: 'plan' }]];
const definitions = trace => trace.lines.map(line => [line.id, { ...line, color: colors[line.role] }]);

export function orderPriceControls(state) {
  const trace = state.tradeReplay.decisionTrace;
  if (trace?.schema !== 'DecisionTrace/v1') return '<span class="order-trace-note">此归档无决策轨迹，请重新运行回测</span>';
  if (!trace.windows.length) return '';
  const keys = definitions(trace).map(([, line]) =>
    '<span class="order-key" style="color:' + line.color + '" title="' + esc(line.description) + '"><i></i>' + esc(line.label) + '</span>');
  const controls = keys.length ? '<label class="order-toggle"><input id="toggle-decisions" type="checkbox" ' +
    (state.showDecisionLines !== false ? 'checked' : '') + '>决策线</label><span class="order-keys">' + keys.join('') + '</span>' : '';
  const hasPlans = state.tradeReplay.events?.some(e => e.type === 'signal' && e.side === 'sell' && e.orderType === 'limit');
  const plans = hasPlans ? '<label class="order-toggle sell-plan" title="含未获受理的卖出计划。点击 K 线查看当时是否挂出。">' +
    '<input id="toggle-sell-plan" type="checkbox" ' + (state.showSellPlan !== false ? 'checked' : '') +
    '><i></i>卖出计划</label>' : '';
  return controls + plans + (state.tradeReplay.priceWindows.length ?
    '<label class="order-toggle" title="回测中已受理的买、补、卖限价单"><input id="toggle-order-prices" type="checkbox" ' +
    (state.showOrderPrices ? 'checked' : '') + '>委托虚线</label>' : '') + decisionMarkup(trace);
}

export function mapOrderPrices(windows, bars, timeframe, stamp, fields = Object.entries(types)) {
  const size = windowCount(timeframe);
  const barIndexes = new Map(bars.map((bar, index) => [bar.time, index]));
  const lanes = Object.fromEntries(fields.map(([kind]) => [kind, []]));
  const byCandle = new Map();
  const byWindow = new Map();
  for (const window of windows) {
    const candle = candleFor(window.time, size, stamp);
    if (!candle) continue;
    const { time, slot } = candle;
    const index = barIndexes.get(time);
    if (index === undefined) continue;
    if (!byCandle.has(time)) byCandle.set(time, []);
    byCandle.get(time).push(window);
    byWindow.set(stamp(window.time), window);
    for (const [kind] of fields) {
      if (!Number.isFinite(window[kind])) continue;
      lanes[kind].push({
        time, ordinal: index * size + slot % size, offset: (slot % size + .5) / size - .5,
        price: window[kind], source: window.time, plan: window.plan,
      });
    }
  }
  return { lanes, byCandle, byWindow, size };
}

function mountLayer({ chart, candles, bars, timeframe, stamp, priceValue, actions, onToggle }, windows, fields, control, key, dashed) {
  const toggle = document.querySelector(control);
  if (!toggle) return {};
  const { lanes, byCandle, byWindow, size } = mapOrderPrices(windows, bars, timeframe, stamp, fields);
  const scale = chart.timeScale();
  let selected, refresh;
  const renderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const spacing = scale.logicalToCoordinate(1) - scale.logicalToCoordinate(0);
        if (!(spacing > 0)) return;
        const half = spacing / size / 2;
        ctx.save();
        const annotations = [];
        for (const [kind, style] of fields) {
          const annotate = style.role === 'plan' || kind === 'trail' && style.role === 'exit' ||
            kind === 'target' && ['跟踪激活','达标检查'].includes(style.label);
          const segments = [];
          ctx.lineWidth = dashed ? 3.5 : style.role === 'plan' || style.role === 'exit' ? 2.6 : 1.8;
          ctx.strokeStyle = style.color;
          ctx.setLineDash(style.role === 'plan' ? [9, 4] : dashed ? [4, 3] : style.role === 'cost' ? [2, 4] : []);
          if (dashed) ctx.strokeStyle = '#1d3349';
          ctx.beginPath();
          let previous = null;
          for (const point of lanes[kind]) {
            const { time, price, ordinal, offset } = point;
            const center = scale.timeToCoordinate(time);
            const y = candles.priceToCoordinate(priceValue(price));
            const x = center + offset * spacing;
            if (center === null || y === null || x + half < 0 || x - half > mediaSize.width) {
              previous = null;
              continue;
            }
            const left = x - half;
            if (!dashed && previous && ordinal === previous.ordinal + 1 && Math.abs(left - previous.right) < 1) {
              ctx.lineTo(left, y);
            } else {
              ctx.moveTo(left, y);
            }
            const right = x + half;
            if (annotate) addSegment(segments, point, left, right, y, point.source === selected);
            ctx.lineTo(right, y);
            previous = { right, ordinal };
          }
          ctx.stroke();
          if (segments.length) annotations.push({ kind: style.label==='达标检查'?'evaluate':kind, color: style.color, segments });
        }
        for (const { kind, color, segments } of annotations) drawPriceTags(ctx, mediaSize, kind, color, segments);
        ctx.restore();
      });
    },
  };
  const views = [{ renderer: () => renderer }];
  const primitive = {
    attached({ requestUpdate }) { refresh = requestUpdate; requestUpdate(); },
    detached() { refresh = null; },
    paneViews: () => views,
    autoscaleInfo(start, end) {
      let minValue = Infinity, maxValue = -Infinity;
      for (const [kind] of fields) for (const point of lanes[kind]) {
        const index = scale.timeToIndex(point.time);
        if (index === null || index < start || index > end) continue;
        const value = priceValue(point.price);
        minValue = Math.min(minValue, value);
        maxValue = Math.max(maxValue, value);
      }
      return minValue === Infinity ? null : { priceRange: { minValue, maxValue } };
    },
  };
  if (toggle.checked) candles.attachPrimitive(primitive);
  toggle.onchange = () => {
    actions.setChartState({ [key]: toggle.checked });
    if (toggle.checked) candles.attachPrimitive(primitive);
    else candles.detachPrimitive(primitive);
    onToggle();
  };
  return {
    focus(time) { selected = time; refresh?.(); },
    readout(time) {
      if (!toggle.checked) return '';
      const windows = byCandle.get(time) ?? [];
      return fields.map(([kind, { label, color }]) => {
        const values = windows.flatMap(window => Number.isFinite(window[kind]) ? [window[kind]] : []);
        if (!values.length) return '';
        const low = Math.min(...values).toFixed(2), high = Math.max(...values).toFixed(2);
        const statuses = kind === 'sellPlan' ? [...new Set(windows.map(w => sellPlanStatus(w.plan)))] : [];
        const note = statuses.length > 1 ? ' · 多个状态，见明细' : statuses.length ? ' · ' + statuses[0] : '';
        return `<span style="color:${color}">${esc(label)} <b>${low === high ? low : low + '–' + high}</b>${esc(note)}</span>`;
      }).join('');
    },
    atFill(trade) {
      const time = trade.time.slice(11, 16);
      const close = closes.find(end => end >= time);
      if (!close) return null;
      const window = byWindow.get(stamp(trade.time.slice(0, 10) + ' ' + close + ':00'));
      return window?.[trade.kind] ?? null;
    },
  };
}

export function mountOrderPrices(options) {
  const { replay } = options;
  const trace = replay?.decisionTrace;
  if (trace?.schema !== 'DecisionTrace/v1' || !trace.windows.length) return {};
  const decisions = mountLayer(options, trace.windows.map(({ time, levels }) => ({ time, ...levels })),
    definitions(trace), '#toggle-decisions', 'showDecisionLines', false);
  const plans = indexSellPlans(trace, replay.events);
  const selling = mountLayer(options, plans.windows, sellField, '#toggle-sell-plan', 'showSellPlan', false);
  const orders = mountLayer(options, replay.priceWindows, fields, '#toggle-order-prices', 'showOrderPrices', true);
  return {
    select: mountDecisionDetails(replay, options.onDay),
    sellPlanAt: time => plans.atClose.get(time),
    focus(time) { decisions.focus?.(time); selling.focus?.(plans.activatedAt.get(time) ?? time); },
    readout: time => (decisions.readout?.(time) ?? '') + (selling.readout?.(time) ?? '') + (orders.readout?.(time) ?? ''),
    atFill: trade => orders.atFill?.(trade) ?? null,
  };
}
