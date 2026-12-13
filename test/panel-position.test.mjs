import test from 'node:test';
import assert from 'node:assert/strict';
import { dragArea, movePanel } from '../public/controllers/panel-position.mjs';
import { revealAnchor } from '../public/charts/state-marker.mjs';
import { bindStatePanel, statePanel } from '../public/views/strategy-state.mjs';

const stage = { clientWidth: 1260, clientHeight: 640 };
const panel = { offsetWidth: 380, offsetHeight: 300 };
const axes = { left: 72, right: 80, bottom: 28 };

test('四角约束同时扣除左轴、右轴、时间轴与面板自身宽高', () => {
  const area = dragArea(stage, panel, axes);
  assert.deepEqual(area, { left: 80, top: 8, dx: 712, dy: 296 });
  for (const x of [0, 1]) for (const y of [0, 1]) {
    const point = movePanel(area, { x: .5, y: .5 }, x ? 1500 : -1500, y ? 800 : -800);
    assert.deepEqual(point, { x, y });
    assert.ok(area.left + point.x * area.dx + panel.offsetWidth <= stage.clientWidth - axes.right - 8);
    assert.ok(area.top + point.y * area.dy + panel.offsetHeight <= stage.clientHeight - axes.bottom - 8);
  }
});

test('按可移动范围保存位置，换尺寸或切换对照轴后仍能复用，零行程不产生无穷值', () => {
  const point = movePanel(dragArea(stage, panel, axes), { x: 1, y: 0 }, -356, 148);
  assert.deepEqual(point, { x: .5, y: .5 });
  const area = dragArea({ clientWidth: 900, clientHeight: 500 }, panel, { ...axes, left: 0 });
  assert.equal(area.left + point.x * area.dx, 220);
  assert.equal(area.top + point.y * area.dy, 86);
  const fixed = dragArea({ clientWidth: 400, clientHeight: 300 }, panel, axes);
  assert.deepEqual(movePanel(fixed, point, 180, 90), point);
});

test('选中点只在实际受遮挡或离开视野时移动，左中右均选较宽空隙', () => {
  const left = { left: 8, right: 388, top: 8, bottom: 308 };
  const right = { ...left, left: 612, right: 992 };
  assert.equal(revealAnchor(1000, left, 120, 360), null);
  assert.equal(revealAnchor(1000, left, 800, 60), null);
  assert.equal(revealAnchor(1000, null, 120, 40), null);
  assert.ok(revealAnchor(1000, left, 0, 140) > .5);
  assert.ok(revealAnchor(1000, right, 790, 110) < .5);
  assert.ok(revealAnchor(1000, { ...left, left: 245, right: 625 }, 500, 210) > .625);
  assert.equal(revealAnchor(1000, null, null, null), .46);
});

test('模拟持仓与均价可独立刷新，空仓不显示虚构的零元均价', () => {
  assert.match(statePanel(), /当前持仓/);
  const quantity = {}, price = { nextElementSibling: {} };
  const elements = { '[data-shares]': quantity, '[data-average]': price };
  const root = {
    querySelector: key => elements[key] ?? { querySelector: () => null },
    querySelectorAll: () => [{}, {}],
  };
  const show = bindStatePanel(root, { nodes: [{ id: 'demo', label: '样例' }] }, {});
  function render(shares, average) {
    show({ time: '2026-07-31 13:30:00', after: {
      node: 'demo', shares, average, reason: '', plan: '', next: [], loop: '',
    } }, 0, 1);
    return [quantity.textContent, price.textContent, price.nextElementSibling.hidden];
  }
  assert.deepEqual(render(1400, 14.43), ['1,400', '14.43', false]);
  assert.deepEqual(render(0, null), ['0', '—', true]);
  assert.deepEqual(render(600, 12.1), ['600', '12.10', false]);
});
