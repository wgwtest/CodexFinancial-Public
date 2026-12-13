// 前端格式化纯函数：转义、数字、百分比与图标。
// 不持有状态，也不拼接接口地址。
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const num = (v, d = 2) => typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—';

export const percent = v => v === null || v === undefined ? '—' : (v * 100).toFixed(2) + '%';

export const time = v => v?.slice(11, 16) || '—';

const yuan = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
export const capitalLabel = value => Number.isFinite(value) ? `本金 ${yuan.format(value)} 元` : '模拟回放';

const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',
  flask: '<path d="M9 3h6m-5 0v6L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-6 5h6M7 5V3h11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5M5 7a8 8 0 0 1 13-2l2 2M4 17l2 2a8 8 0 0 0 13-2"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
  line: '<path d="M3 18l5-6 5 3 8-11M3 21h18"/>',
  shield: '<path d="M12 3l8 4v6c0 5-8 9-8 9s-8-4-8-9V7zM8 12l3 3 5-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  file: '<path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8M8 16h6"/>',
};

export const icon = name =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.grid}</svg>`;

/** 方向标签。 */
export function direction(r) {
  if (r.direction === null) return '<span class="direction flat">待评价</span>';
  const kind = r.direction > 0 ? 'up' : r.direction < 0 ? 'down' : 'flat';
  const label = r.direction > 0 ? '↗ 偏涨' : r.direction < 0 ? '↘ 偏跌' : '→ 持平';
  return `<span class="direction ${kind}">${label}</span>`;
}

/** 评价结果标签。 */
export function result(r) {
  if (r.directionHit === null) return '<span class="result wait">未评分</span>';
  return `<span class="result ${r.directionHit ? 'hit' : 'miss'}">${r.directionHit ? '✓ 方向正确' : '× 方向错误'}</span>`;
}

// 只接受带时区的时间戳，避免浏览器本地时间以及行情日期影响版本顺序。
const beijing = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});
function instant(value) {
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
export function beijingTime(value) {
  const ms = instant(value);
  return ms === null ? '时间未登记' : beijing.format(ms);
}
export function newestSchemes(items) {
  const stamp = item => instant(item.profile?.registeredAt) ?? -Infinity;
  return [...items].sort((a,b) => stamp(b)-stamp(a) || a.file.localeCompare(b.file));
}
