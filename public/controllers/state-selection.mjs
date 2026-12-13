import { candleFor, windowCount } from '../state/window-time.mjs';
import { bindStatePanel } from '../views/strategy-state.mjs';

// 只按时间归属映射。禁止把交易日不匹配的窗口挪到下一根有行情的 K 线上。
export function indexStateWindows(windows, bars, stamp, timeframe) {
  const items = [], byCandle = new Map(), byTime = new Map();
  const candles = new Map(bars.map(bar => [bar.time, bar]));
  const size = windowCount(timeframe);
  for (const row of windows) {
    const bar = candles.get(candleFor(row.time, size, stamp)?.time);
    if (!bar) continue;
    byTime.set(stamp(row.time), items.length);
    byCandle.set(bar.time, items.length);
    items.push({ row, bar });
  }
  return { items, byCandle, byTime };
}

/** 回放选择只有一个写入口。图表导航、半小时步进和明细共同使用该位置。 */
export function bindStateSelection({ state, actions, bars, stamp, marker, reveal, selectDetails, sellPlanAt, onReadout }) {
  const toggle = document.querySelector('#toggle-state');
  const detail = document.querySelector('#decision-open');
  const timeString = epoch => new Date((epoch + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
  if (!toggle) return {
    trade: selectDetails, candle: t => { selectDetails?.(timeString(t)); },
  };
  const trace = state.tradeReplay.decisionTrace;
  const { items, byCandle, byTime } = indexStateWindows(trace.windows, bars, stamp, state.timeframe);
  if (!items.length) { toggle.disabled = true; return {}; }
  const panel = document.querySelector('#state-float');
  const saved = byTime.get(stamp(state.stateWindow || ''));
  let index = saved ?? items.length - 1;
  const show = bindStatePanel(panel, trace.stateGraph, {
    workflow: state.tradeReplay.workflow, sellPlanAt,
    step: delta => select(index + delta, true, true),
    close() { select(index, false); toggle.focus({ preventScroll: true }); },
    details() { detail.click(); },
  });

  function select(position, open, focus = false) {
    const item = items[position];
    if (!item) return;
    const { row, bar } = item;
    index = position;
    panel.hidden = !open;
    toggle.checked = open;
    actions.setChartState({ stateWindow: row.time, showStrategyState: open });
    if (open) show(row, position, items.length);
    selectDetails?.(row.time);
    marker(open ? item : null);
    onReadout(open ? item : null);
    if (open && focus) {
      reveal(bar, panel, false, row.close);
      if (!panel.contains(document.activeElement) && !document.querySelector('#decision-panel:popover-open')) {
        panel.focus({ preventScroll: true });
      }
    }
    return true;
  }
  function trade(time, source) {
    if (source === 'init' && saved !== undefined) return;
    const at = stamp(time);
    const pos = byTime.get(at);
    select(pos, source !== 'init' || toggle.checked, source !== 'init');
  }
  toggle.onchange = () => select(index, toggle.checked, true);
  select(index, saved !== undefined && !!state.showStrategyState);
  return {
    trade,
    candle: t => select(byCandle.get(t), true, true),
    day: date => {
      select(items.findLastIndex(({ row }) => row.time.startsWith(date)), toggle.checked, true);
    },
    restore: (zoom = false) => { if (toggle.checked) reveal(items[index].bar, panel, zoom, items[index].row.close); },
  };
}
