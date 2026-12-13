// 只给当前选段或足够宽的连续区段标价，避免年度视野中文字盖满 K 线。
import { num } from '../state/format.mjs';

export function priceTag(kind, price, plan) {
  if (kind === 'sellPlan') {
    const status = plan.status === 'rejected' ? '未挂出' : plan.status === 'accepted' ? '已受理' : '待确认';
    return '计划卖价 ' + num(price) + ' · ' + status;
  }
  if (kind === 'evaluate') return '30分钟收盘 ≥ ' + num(price) + ' 检查延续';
  if (kind === 'trail') return '30分钟收盘 ≤ ' + num(price) + ' 触发卖出';
  if (kind === 'target') return '30分钟收盘 ≥ ' + num(price) + ' 启动跟踪';
}

// 价格分段有变化或有空档时，标注必须附着在相应片段上。
export function addSegment(segments, point, left, right, y, selected) {
  const prev = segments.at(-1);
  if (prev && prev.price === point.price && prev.status === point.plan?.status &&
      prev.last + 1 === point.ordinal && Math.abs(prev.right - left) < 1) {
    prev.last = point.ordinal;
    prev.right = right;
    if (selected) prev.focus = (left + right) / 2;
    return;
  }
  segments.push({ price: point.price, status: point.plan?.status, plan: point.plan,
    left, right, y, last: point.ordinal, focus: selected ? (left + right) / 2 : null });
}

export function drawPriceTags(ctx, size, kind, color, segments) {
  if (!segments.length) return;
  const width = size.width;
  const length = seg => Math.min(width, seg.right) - Math.max(0, seg.left);
  const active = segments.find(s => s.focus !== null);
  const best = active ?? segments.reduce((a, b) => length(a) > length(b) ? a : b);
  if (!active && length(best) < (kind === 'sellPlan' ? 48 : 106)) return;
  const { price, plan, y, focus } = best;
  if (y < 0 || y > size.height) return;
  const label = priceTag(kind, price, plan);
  ctx.save();
  ctx.font = '600 13px "Microsoft YaHei UI", sans-serif';
  ctx.textBaseline = 'middle';
  const w = Math.ceil(ctx.measureText(label).width) + 18, h = 25;
  // 激活标签向左避开突破时的 K 线与选中圆点，退出条件朝右展开。
  const start = Math.max(0, best.left), end = Math.min(width, best.right);
  const inset = Math.min(28, length(best) / 2);
  const point = ['target','evaluate'].includes(kind) ? Math.max(start + inset, (focus ?? end) - 40)
    : focus ?? start + inset;
  const anchor = Math.min(width - 5, Math.max(5, point));
  const alignLeft = (['target','evaluate'].includes(kind) || anchor + w > width) && anchor > w;
  const x = Math.max(3, Math.min(width - w - 3, alignLeft ? anchor - w + 14 : anchor - 14));
  const below = kind === 'trail' ? y + h + 15 < size.height : y < h + 12;
  const top = below ? y + 10 : y - h - 8;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(anchor, y);
  ctx.lineTo(anchor, below ? top : top + h);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(anchor, y, 3.5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x, top, w, h, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(label, x + 9, top + h/2);
  ctx.restore();
}
