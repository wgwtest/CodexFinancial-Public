// 仅管理浮窗的显示位置。坐标保存在本页视图状态，不进入回测或账户数据。
const clamp = n => Math.min(1, Math.max(0, n));
const home = { x: 1, y: 0 };

export function dragArea(stage, panel, axes) {
  const left = axes.left + 8, top = 8;
  return {
    left, top,
    dx: Math.max(0, stage.clientWidth - axes.right - left - panel.offsetWidth - 8),
    dy: Math.max(0, stage.clientHeight - axes.bottom - top - panel.offsetHeight - 8),
  };
}

export function movePanel(area, origin, dx, dy) {
  return {
    x: area.dx ? clamp(origin.x + dx / area.dx) : origin.x,
    y: area.dy ? clamp(origin.y + dy / area.dy) : origin.y,
  };
}

export function bindPanelPosition(panel, axes, initial, onChange) {
  const stage = panel.parentElement;
  const head = panel.querySelector('.sf-head');
  const reset = panel.querySelector('.sf-reset');
  const lifecycle = new AbortController();
  const listen = (target, event, handler) =>
    target.addEventListener(event, handler, { signal: lifecycle.signal });
  let position = initial ?? home, drag = null;
  const floating = () => !panel.hidden && getComputedStyle(panel).position === 'absolute';
  const bounds = () => dragArea(stage, panel, axes());

  function paint(area, point) {
    panel.style.setProperty('--sf-x', Math.round(area.left + point.x * area.dx) + 'px');
    panel.style.setProperty('--sf-y', Math.round(area.top + point.y * area.dy) + 'px');
  }
  function commit(point) {
    position = point;
    onChange(point);
    layout();
  }
  function cancel() {
    if (!drag) return;
    const { id } = drag;
    drag = null;
    panel.classList.remove('is-dragging');
    if (head.hasPointerCapture(id)) head.releasePointerCapture(id);
    if (floating()) paint(bounds(), position);
  }
  function layout() {
    if (!floating()) { cancel(); return; }
    paint(bounds(), drag?.point ?? position);
  }
  function restore() {
    cancel();
    commit(home);
  }
  listen(head, 'pointerdown', e => {
    if (drag || e.button !== 0 || !e.isPrimary || e.target.closest('button') || !floating()) return;
    e.preventDefault();
    panel.focus({ preventScroll: true });
    head.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, point: position };
    panel.classList.add('is-dragging');
  });
  listen(head, 'pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const area = bounds();
    drag.point = movePanel(area, position, e.clientX - drag.x, e.clientY - drag.y);
    paint(area, drag.point);
  });
  listen(head, 'pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    const point = drag.point;
    drag = null;
    panel.classList.remove('is-dragging');
    commit(point);
  });
  for (const event of ['pointercancel', 'lostpointercapture']) {
    listen(head, event, e => { if (drag?.id === e.pointerId) cancel(); });
  }
  listen(head, 'dblclick', e => { if (!e.target.closest('button')) restore(); });
  listen(reset, 'click', restore);
  listen(panel, 'keydown', e => {
    if (!floating()) return;
    if (e.key === 'Escape' && drag) { e.preventDefault(); cancel(); return; }
    if (e.key === 'Home') { e.preventDefault(); restore(); return; }
    if (drag || !e.shiftKey) return;
    const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (!delta) return;
    e.preventDefault();
    commit(movePanel(bounds(), position, ...delta));
  });
  const resize = new ResizeObserver(layout);
  resize.observe(stage);
  resize.observe(panel);
  layout();
  return {
    layout,
    destroy() {
      lifecycle.abort();
      resize.disconnect();
      cancel();
    },
  };
}
