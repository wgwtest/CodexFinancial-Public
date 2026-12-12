// 将引擎实际记录的半小时委托/触发价投影到 K 线，空窗口保留断点。
const closes = ['10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];
const types = {
  buy: { label: '买入限价', color: '#155aba' },
  add: { label: '补仓限价', color: '#137c60' },
  sell: { label: '卖出限价', color: '#b5410c' },
  arm: { label: '跟踪门槛', color: '#7053a0', dashed: true },
};
const fields = Object.entries(types);

export function orderPriceControls(state) {
  const windows = state.tradeReplay.priceWindows;
  if (!windows?.length) {
    return windows === null ? '<small class="order-trace-note">此历史回放缺少委托价轨迹，可重新运行回测</small>' : '';
  }
  return `<label class="order-toggle"><input id="toggle-order-prices" type="checkbox" ${state.showOrderPrices !== false ? 'checked' : ''}>委托价线</label>
    <span class="order-keys">${fields.map(([kind, type]) =>
      `<span class="order-key order-${kind}"><i aria-hidden="true"></i>${type.label}</span>`).join('')}</span>`;
}

export function mapOrderPrices(windows, bars, timeframe, stamp) {
  const size = timeframe === '1d' ? 8 : timeframe === '1h' ? 2 : 1;
  const barIndexes = new Map(bars.map((bar, index) => [bar.time, index]));
  const lanes = Object.fromEntries(fields.map(([kind]) => [kind, []]));
  const byCandle = new Map();
  const byWindow = new Map();
  for (const window of windows) {
    const slot = closes.indexOf(window.time.slice(11, 16));
    if (slot < 0) continue;
    const close = closes[slot - slot % size + size - 1];
    const time = stamp(window.time.slice(0, 10) + ' ' + close + ':00');
    const index = barIndexes.get(time);
    if (index === undefined) continue;
    if (!byCandle.has(time)) byCandle.set(time, []);
    byCandle.get(time).push(window);
    byWindow.set(stamp(window.time), window);
    for (const [kind] of fields) {
      if (!Number.isFinite(window[kind])) continue;
      lanes[kind].push({
        time, ordinal: index * size + slot % size, offset: (slot % size + .5) / size - .5,
        price: window[kind],
      });
    }
  }
  return { lanes, byCandle, byWindow, size };
}

export function mountOrderPrices({ chart, candles, windows, bars, timeframe, stamp, priceValue, actions, onToggle }) {
  const toggle = document.querySelector('#toggle-order-prices');
  if (!toggle) return {};
  const { lanes, byCandle, byWindow, size } = mapOrderPrices(windows, bars, timeframe, stamp);
  const scale = chart.timeScale();
  const renderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const spacing = scale.logicalToCoordinate(1) - scale.logicalToCoordinate(0);
        if (!(spacing > 0)) return;
        const half = spacing / size / 2;
        ctx.save();
        ctx.lineWidth = 2;
        for (const [kind, style] of fields) {
          ctx.strokeStyle = style.color;
          ctx.setLineDash(style.dashed ? [5, 4] : []);
          ctx.beginPath();
          let previous = null;
          for (const { time, price, ordinal, offset } of lanes[kind]) {
            const center = scale.timeToCoordinate(time);
            const y = candles.priceToCoordinate(priceValue(price));
            const x = center + offset * spacing;
            if (center === null || y === null || x + half < 0 || x - half > mediaSize.width) {
              previous = null;
              continue;
            }
            const left = x - half;
            if (previous && ordinal === previous.ordinal + 1 && Math.abs(left - previous.right) < 1) {
              ctx.lineTo(left, y);
            } else {
              ctx.moveTo(left, y);
            }
            const right = x + half;
            ctx.lineTo(right, y);
            previous = { right, ordinal };
          }
          ctx.stroke();
        }
        ctx.restore();
      });
    },
  };
  const views = [{ renderer: () => renderer }];
  const primitive = {
    attached({ requestUpdate }) { requestUpdate(); },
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
    actions.setChartState({ showOrderPrices: toggle.checked });
    if (toggle.checked) candles.attachPrimitive(primitive);
    else candles.detachPrimitive(primitive);
    onToggle();
  };
  return {
    readout(time) {
      if (!toggle.checked) return '';
      const windows = byCandle.get(time) ?? [];
      return fields.map(([kind, { label }]) => {
        const values = windows.flatMap(window => Number.isFinite(window[kind]) ? [window[kind]] : []);
        if (!values.length) return '';
        const low = Math.min(...values).toFixed(2), high = Math.max(...values).toFixed(2);
        return `<span class="order-${kind}">${label} <b>${low === high ? low : low + '–' + high}</b></span>`;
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
