// 从逐窗事件读取实际提出的限价，不用成交倒推，也不根据策略名重算。
export function sellPlanFor(events) {
  const signal = events.find(e => e.type === 'signal' && e.side === 'sell' &&
    e.orderType === 'limit' && Number.isFinite(e.limit) && e.limit > 0 && e.orderId != null);
  if (!signal) return null;
  // 只读下单时的受理结果。已受理后未成交也可能有 blocked 事件。
  const result = events.find(e => e.orderId === signal.orderId && e.stamp === signal.stamp &&
    (e.type === 'submitted' || e.type === 'blocked'));
  const status = result?.type === 'submitted' ? 'accepted' : result ? 'rejected' : 'planned';
  return { price: signal.limit, stamp: signal.stamp, status,
    reason: result?.reason, upper: result?.upper, lower: result?.lower };
}

export function sellPlanStatus(plan) {
  if (plan.status === 'accepted') return '已受理';
  if (plan.status !== 'rejected') return '计划价';
  if (plan.reason === 'daily_price_limit') {
    if (Number.isFinite(plan.upper) && plan.price > plan.upper) return '超涨停 ' + plan.upper.toFixed(2) + ' · 未挂出';
    if (Number.isFinite(plan.lower) && plan.price < plan.lower) return '低于跌停 ' + plan.lower.toFixed(2) + ' · 未挂出';
  }
  return plan.reason === 'price_cage_rejected' ? '价格笼子限制 · 未挂出' : '未挂出';
}

export function indexSellPlans(trace, events = []) {
  const windows = [], atClose = new Map(), activatedAt = new Map();
  let previous;
  for (const row of trace.windows) {
    const slice = events.slice(row.firstEvent, row.endEvent);
    const plan = sellPlanFor(slice);
    if (plan) {
      windows.push({ time: row.time, sellPlan: plan.price, plan });
      atClose.set(row.time, plan);
      // 激活收盘与下一窗口起点可为同一时刻。只关联该时刻发出的信号，
      // 不跨午休、隔夜，也不把之后的成交或到期带回激活窗口。
      if (previous?.activated && previous.minute === row.start && plan.stamp === row.start) {
        activatedAt.set(previous.time, row.time);
        atClose.set(previous.time, plan);
      }
    }
    previous = { time: row.time, minute: row.time.slice(0, 16), activated: slice.some(e => e.type === 'triggered') };
  }
  return { windows, atClose, activatedAt };
}
