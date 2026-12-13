// 成交回放叠加层：成交标记与逐笔详情。
// 只读取状态；选中成交通过 store action 记录，不直接修改共享状态。
import { candleFor, windowCount } from '../state/window-time.mjs';
import { capitalLabel } from '../state/format.mjs';
const marks = {
  buy: { label: '首仓买入', symbol: '买', color: '#155aba' },
  add: { label: '补仓买入', symbol: '补', color: '#137c60' },
  sell: { label: '卖出', symbol: '卖', color: '#b5410c' },
};
const exitLabels = {
  basket_target: '达到整仓目标', profit_limit: '反弹止盈', profit_partial: '分批止盈',
  target_exit: '达标兑现', trail_exit: '跟踪退出', loss_exit: '亏损风控', time_exit: '到期退出', account_loss_exit: '账户风控',
};
const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = value => (value > 0 ? '+' : '') + money.format(value);

export function tradeReadoutMarkup(priceControls = '') {
  return `<div class="strategy-overview" hidden>
   <span id="trade-summary" role="status" hidden></span>
   <div id="trade-comparison" class="trade-comparison" hidden></div>
 </div>
 <div class="trade-readout" aria-label="模拟成交详情">
   <div class="trade-navigation">
     <button type="button" id="trade-prev" aria-label="上一笔成交">‹</button>
     <span id="trade-position"></span>
     <button type="button" id="trade-next" aria-label="下一笔成交">›</button>
   </div>
   <div class="trade-values" id="trade-detail" aria-live="polite"></div>
   ${priceControls ? `<div class="order-controls">${priceControls}</div>` : ''}
   <button type="button" id="trade-focus" class="chart-reset">定位成交</button>
 </div>`;
}

/**
 * 图表 K 线与成交窗口都使用收盘时间戳。
 * 行情缺少某根 K 线时绝不把成交挪到另一个交易日。
 */
export function matchTradeCandles(trades, bars, stamp, replay, timeframe) {
  // 成交时间可细于半小时。用引擎的事件区间反查所属窗口，不用相同时间戳猜先后。
  const ends = new Map();
  for (const row of replay?.decisionTrace?.windows ?? []) {
    for (let i = row.firstEvent; i < row.endEvent; i++) {
      const event = replay.events?.[i];
      if (event?.type === 'filled') ends.set(event.orderId, row.time);
    }
  }
  const byDate = new Map();
  for (const bar of bars) {
    if (!byDate.has(bar.date)) byDate.set(bar.date, []);
    byDate.get(bar.date).push(bar);
  }
  return trades.flatMap(trade => {
    const windowTime = ends.get(trade.orderId) ?? trade.time;
    const day = byDate.get(windowTime.slice(0, 10));
    const end = timeframe && candleFor(windowTime, windowCount(timeframe), stamp);
    const candle = end ? day?.find(bar => bar.time === end.time) : day?.find(bar => bar.time >= stamp(windowTime));
    return candle ? [{ ...trade, windowTime, candleTime: candle.time }] : [];
  });
}

// 成交导航与当前窗口严格分开。没有成交的时间只允许跳向相邻的真实成交。
export function tradeNeighbors(matches, time) {
  const index = matches.findIndex(trade => (trade.windowTime ?? trade.time) >= time);
  const current = (matches[index]?.windowTime ?? matches[index]?.time) === time ? index : -1;
  return {
    current, previous: index < 0 ? matches.length - 1 : index - 1,
    next: current < 0 ? index : current + 1,
  };
}

function attachTradeBadges(chart, series, trades, priceValue) {
  const width = 26, height = 23;
  const offsets = [25, 51, 77, 103, -25, -51, -77, -103];
  const scale = chart.timeScale();
  const points = trades.map((trade, index) => ({
    index, time: trade.candleTime, price: priceValue(trade.price), kind: trade.kind, ...marks[trade.kind],
  }));
  let selected = -1, visible = [], requestUpdate = () => {};

  function layout(mediaWidth, mediaHeight) {
    const placed = [];
    for (const point of points) {
      const x = scale.timeToCoordinate(point.time), y = series.priceToCoordinate(point.price);
      if (x === null || y === null || x < 0 || x > mediaWidth || y < 0 || y > mediaHeight) continue;
      const left = Math.max(2, Math.min(x - width / 2, mediaWidth - width - 2));
      const direction = point.kind === 'sell' ? -1 : 1;
      const choices = offsets.map(offset => Math.max(2, Math.min(y + direction * offset - height / 2, mediaHeight - height - 2)));
      const top = choices.find(candidate => placed.every(other =>
        left + width + 2 < other.left || other.left + width + 2 < left ||
        candidate + height + 2 < other.top || other.top + height + 2 < candidate)) ?? choices[0];
      placed.push({ ...point, x, y, left, top });
    }
    return placed.sort((a, b) => Number(a.index === selected) - Number(b.index === selected));
  }

  const renderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width: mediaWidth, height: mediaHeight } }) => {
        visible = layout(mediaWidth, mediaHeight);
        ctx.save();
        ctx.lineCap = 'round';
        for (const { x, y, left, top, color } of visible) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(left + width / 2, top + height / 2);
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.75;
          ctx.stroke();
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 15px "Microsoft YaHei", sans-serif';
        for (const { index, left, top, color, symbol } of visible) {
          ctx.beginPath();
          ctx.roundRect(left, top, width, height, 5);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = index === selected ? '#142f49' : '#fff';
          ctx.lineWidth = index === selected ? 2.5 : 1.75;
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.fillText(symbol, left + width / 2, top + height / 2 + 1);
        }
        ctx.restore();
      });
    },
  };
  const views = [{ zOrder: () => 'top', renderer: () => renderer }];
  const pick = ({ x, y }) => visible.findLast(p =>
    (x >= p.left - 2 && x <= p.left + width + 2 && y >= p.top - 2 && y <= p.top + height + 2) ||
    Math.hypot(p.x - x, p.y - y) <= 6);
  series.attachPrimitive({
    attached(params) { requestUpdate = params.requestUpdate; },
    paneViews: () => views,
    autoscaleInfo(start, end) {
      const prices = points.flatMap(point => {
        const index = scale.timeToIndex(point.time);
        return index !== null && index >= start && index <= end ? [point.price] : [];
      });
      return prices.length ? { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } } : null;
    },
    hitTest(x, y) {
      const hit = pick({ x, y });
      return hit ? { externalId: 'trade-' + hit.index, zOrder: 'top', hitTestPriority: 2, cursorStyle: 'pointer' } : null;
    },
  });
  return { pick, setSelected(index) { selected = index; requestUpdate(); } };
}

/**
 * 挂载成交叠加层。
 * @param {object} options
 * @param {object} options.chart 图表实例
 * @param {object} options.candles K 线序列
 * @param {object} options.state 页面状态
 * @param {object} options.actions store action
 * @param {object[]} options.bars 已转换的 K 线
 * @param {(t: string) => number} options.stamp 时间戳转换
 * @param {(v: number) => number} options.priceValue 价格刻度转换
 */
export function mountTradeOverlay({ chart, candles, state, actions, bars, stamp, priceValue, orderLimit, onSelect, onCandle }) {
  const replay = state.tradeReplay;
  const book = replay?.books.find(row => row.id === state.strategyView);
  const summary = document.querySelector('#trade-summary');
  const detail = document.querySelector('#trade-detail');
  if (!book || !summary || !detail) return;
  const matches = matchTradeCandles(book.trades, bars, stamp, replay, state.timeframe);
  const unmatched = book.trades.length - matches.length;
  summary.hidden = unmatched === 0;
  summary.textContent = unmatched ? `${unmatched} 笔成交缺少对应 K 线` : '';
  const comparison = document.querySelector('#trade-comparison');
  const others = replay.comparisons ?? [];
  summary.parentElement.hidden = unmatched === 0 && others.length === 0;
  if (others.length) {
    comparison.hidden = false;
    const label = document.createElement('span');
    label.className = 'trade-comparison-label';
    label.textContent = `同口径对照 ${others.length} 个方案`;
    comparison.replaceChildren(label, ...others.map(other => {
      const row = document.createElement('span');
      row.className = 'trade-comparison-row';
      const timing = other.timing?.delay === undefined ? '' : ` · 下单时点 +${other.timing.delay}`;
      row.textContent = `${other.strategy} v${other.version} · ${capitalLabel(other.metrics.capital)} · 扣费收益 ` +
        `${signed(other.metrics.liquidationReturnPct)}% · 最大回撤 ` +
        `${money.format(other.metrics.maxDDPct)}% · 最高投入 ${money.format(other.metrics.maxDeployed)} 元${timing}`;
      return row;
    }));
  }
  summary.title = `${replay.source} · ${replay.from} 至 ${replay.to} · 北京时间`;

  const layer = attachTradeBadges(chart, candles, matches, priceValue);
  const previous = document.querySelector('#trade-prev');
  const next = document.querySelector('#trade-next');
  const focus = document.querySelector('#trade-focus');
  const position = document.querySelector('#trade-position');
  let current = Math.max(0, matches.findIndex(trade => trade.time === state.focusTradeTime));

  let before, after;
  const jumpTo = () => {
    const trade = matches[current];
    if (!trade) return;
    const i = bars.findIndex(bar => bar.time === trade.candleTime);
    chart.timeScale().setVisibleRange({
      from: bars[Math.max(0, i - 12)].time, to: bars[Math.min(bars.length - 1, i + 12)].time,
    });
  };
  function select(index, reveal = false, source = 'trade') {
    current = index;
    before = index - 1;
    after = index + 1;
    const trade = matches[current];
    previous.disabled = !trade || current === 0;
    next.disabled = !trade || current === matches.length - 1;
    focus.disabled = !trade;
    position.textContent = trade ? `${current + 1} / ${matches.length}` : '0 / 0';
    if (!trade) {
      detail.textContent = '当前图表没有可定位的成交';
      return;
    }
    if (source !== 'sync') onSelect?.(trade.windowTime, source);
    actions.setFocusTradeTime(trade.time);
    const kind = document.createElement('strong');
    kind.className = 'trade-' + trade.kind;
    kind.textContent = marks[trade.kind].label;
    const fields = [
      `${trade.time.slice(0, 16)} 窗口截止`, `${money.format(trade.price)} 元 × ${trade.shares} 股`,
      `成交后 ${trade.holdings} 股`,
    ];
    const limit = orderLimit?.(trade);
    if (limit != null) fields.splice(2, 0, `对应限价 ${money.format(limit)} 元`);
    else if (orderLimit && trade.orderType === 'market') {
      fields.splice(2, 0, '市价退出');
    }
    if (trade.kind === 'sell') {
      const fill = replay.events?.find(e => e.type === 'filled' && e.orderId === trade.orderId);
      if (fill?.consumedLots?.length) {
        fields.push('卖前可卖 ' + fill.sellableBefore + ' 股');
        kind.title = '卖出批次 ' + fill.consumedLots.map(lot => lot.date + ' × ' + lot.qty + ' 股').join('，');
      }
      if (trade.reason) fields.push(exitLabels[trade.reason] ?? trade.reason);
      fields.push(`扣费净盈亏 ${signed(trade.net)} 元`);
    }
    detail.replaceChildren(kind, ...fields.map(text => {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }));
    layer.setSelected(current);
    if (reveal) {
      const range = chart.timeScale().getVisibleRange();
      if (!range || trade.candleTime < range.from || trade.candleTime > range.to) jumpTo();
    }
  }
  previous.onclick = () => select(before, true);
  next.onclick = () => select(after, true);
  focus.onclick = () => { select(current); jumpTo(); };
  chart.subscribeClick(event => {
    const hitBadge = event.paneIndex === 0 && event.point ? layer.pick(event.point) : null;
    if (hitBadge) { select(hitBadge.index); return; }
    if (typeof event.time === 'number' && onCandle?.(event.time)) return;
    const candidates = matches.map((trade, index) => ({ trade, index }))
      .filter(({ trade }) => event.time === trade.candleTime);
    if (!candidates.length) return;
    const price = event.point ? candles.coordinateToPrice(event.point.y) : null;
    const hit = price === null ? candidates[0] : candidates.reduce((left, right) =>
      Math.abs(priceValue(left.trade.price) - price) <= Math.abs(priceValue(right.trade.price) - price) ? left : right);
    select(hit.index, false, 'sync');
  });
  select(current, false, 'init');
  return time => {
    if (!time) { select(current, false, 'sync'); return; }
    const neighbors = tradeNeighbors(matches, time);
    if (neighbors.current >= 0) {
      if (matches[current]?.windowTime !== time || focus.disabled) select(neighbors.current, false, 'sync');
      return;
    }
    before = neighbors.previous;
    after = neighbors.next;
    previous.disabled = !matches[before];
    next.disabled = !matches[after];
    focus.disabled = true;
    position.textContent = '— / ' + matches.length;
    detail.textContent = time.slice(0, 16) + ' · 本窗口无成交';
    layer.setSelected(-1);
  };
}
