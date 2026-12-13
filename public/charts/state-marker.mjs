// 面板和十字光标互不依赖。选中点随时间轴和价格轴的当前转换重绘。
export function attachStateMarker(chart, candles, priceValue) {
  const scale = chart.timeScale();
  let selected = null, refresh = () => {};
  const renderer = {
    draw(target) {
      if (!selected) return;
      const { bar, row } = selected;
      const x = scale.timeToCoordinate(bar.time);
      const y = candles.priceToCoordinate(priceValue(row.close));
      if (x === null || y === null) return;
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { height, width } }) => {
        if (x < 0 || x > width) return;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#27455aab';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(x, y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#00755e';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      });
    },
  };
  const axis = {
    visible: () => selected !== null && scale.timeToCoordinate(selected.bar.time) !== null,
    tickVisible: () => false,
    coordinate: () => selected ? scale.timeToCoordinate(selected.bar.time) ?? -1 : -1,
    text: () => selected?.row.time.slice(5, 16) ?? '',
    textColor: () => '#fff', backColor: () => '#18324c',
  };
  const views = [{ zOrder: () => 'top', renderer: () => renderer }];
  candles.attachPrimitive({
    attached(p) { refresh = p.requestUpdate; },
    detached() { refresh = () => {}; },
    paneViews: () => views, timeAxisViews: () => [axis],
  });
  return item => { selected = item; refresh(); };
}

// 依据浮窗的实际遮挡选取较宽的空白区，不假设浮窗总在右侧。
export function revealAnchor(width, box, x, y, zoom) {
  const visible = x !== null && x >= 8 && x <= width - 8;
  const blocked = box && x >= box.left - 10 && x <= box.right + 10 &&
    (y == null || y >= box.top - 10 && y <= box.bottom + 10);
  if (!zoom && visible && !blocked) return null;
  if (!box) return .46;
  return box.left >= width - box.right ? box.left / (2 * width) : (width + box.right) / (2 * width);
}

export function revealState(chart, bars, bar, panel, zoom = false, y = null) {
  const scale = chart.timeScale();
  const range = scale.getVisibleLogicalRange();
  const pos = scale.timeToIndex(bar.time);
  const width = scale.width();
  if (!range || pos === null || width <= 0) return;
  let box = null;
  if (getComputedStyle(panel).position === 'absolute') {
    const left = panel.offsetLeft - chart.priceScale('left').width();
    const top = panel.offsetTop;
    box = { left, top, right: left + panel.offsetWidth, bottom: top + panel.offsetHeight };
  }
  const anchor = revealAnchor(width, box, scale.timeToCoordinate(bar.time), y, zoom);
  if (anchor === null) return;
  const span = zoom ? Math.min(bars.length, 92) : range.to - range.from;
  // 左侧有浮窗时允许首根 K 线前留白，避免定位后选中点仍在浮窗下。
  const start = pos - span * anchor;
  const from = anchor > .5 ? start : Math.max(-.5, start);
  scale.setVisibleLogicalRange({ from, to: from + span });
}
