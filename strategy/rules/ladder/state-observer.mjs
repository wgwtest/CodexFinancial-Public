// 收盘快照只使用本窗已完成的事件和规则上下文，不重跑交易计划。
import { addGate, addLevel, entryGate, entrySignal, exitLevels, exitReasonAt, hasAddLevel, lastTriggerPrice } from './conditions.mjs';

export const stateGraph = {
  nodes: [
    { id: 'flat', label: '空仓等待' },
    { id: 'entryPending', label: '首买挂单' },
    { id: 'holding', label: '持仓等待' },
    { id: 'addPending', label: '补仓挂单' },
    { id: 'tracking', label: '跟踪止盈' },
    { id: 'exitPending', label: '待卖出' },
    { id: 'cooldown', label: '退出冷却' },
  ],
};

const price = value => value.toFixed(2);
const next = (to, condition) => ({ to, condition });
const exits = [
  next('flat', '清仓且无需冷却'),
  next('cooldown', '清仓且触发冷却'),
];
const exitNames = {
  target_exit: '达标兑现', account_loss_exit: '账户风控', loss_exit: '止损', time_exit: '持仓到期', trail_exit: '跟踪退出',
  profit_limit: '止盈限价', basket_target: '整仓止盈', profit_partial: '分批止盈', clip_low_cost_lot: '减仓',
};

function blockReason(event) {
  if (!event) return '';
  if (event.reason === 'daily_price_limit') return '限价 ' + price(event.limit) + ' 超出当日范围';
  return ({
    price_cage_rejected: '申报价超出价格笼子', risk_budget: '风险预算不足', cash: '可用资金不足',
    limit_or_liquidity: '限价单未成交', forced_missed_order: '模拟漏单', risk_order_unfilled: '退出单未成交',
    t_plus_one: '可卖股数不足',
  })[event.reason] ?? '委托受限';
}

function emptyState(context, fact) {
  const { clock, state, portfolio, market, config: { rules, risk } } = context;
  if (state.lossReentry || state.equityReentry || clock.dayIndex <= state.cooldownUntil) {
    const recovering = state.equityReentry || risk.betaReentry !== 'cooldown';
    const plan = recovering ? '冷却结束且修复条件满足后再评估' : '冷却结束后重新评估入场';
    return {
      node: 'cooldown', reason: fact || (clock.dayIndex <= state.cooldownUntil ? '处于冷却期' : '等待修复条件'),
      plan, next: [next('flat', recovering ? '冷却结束且修复' : '冷却结束')], loop: '暂停入场',
    };
  }
  const exited = clock.dayIndex === portfolio.lastExitDay;
  const gate = entryGate(context);
  const signal = rules.betaEntry === 'priorBand' && entrySignal(rules, market.feature, market.day, []);
  const plan = exited || clock.barIndex === clock.barCount - 1 ? '下个交易日重新评估首买'
    : signal && !gate ? '首买参考 ' + price(signal.limit) + '，按设定时点评估' : '等待入场条件和风控检查通过';
  return {
    node: 'flat', reason: fact || (exited ? '当日已清仓' : gate || '当前空仓，无未结买单'),
    plan, next: [next('entryPending', '首买委托生效'), next('holding', '首买当窗成交')], loop: '等待入场',
  };
}

function pendingBuy({ pending, clock }, events) {
  const add = pending.entryKind === 'add';
  const submitted = events.some(e => e.type === 'submitted' && e.orderId === pending.orderId);
  const remaining = pending.expires - clock.barIndex;
  return {
    node: add ? 'addPending' : 'entryPending',
    reason: (submitted ? '已受理 ' : '继续挂单 ') + price(pending.limit) + ' 元 × ' + pending.qty + ' 股',
    plan: '等待成交，剩余 ' + remaining + ' 个窗口',
    next: [next('holding', add ? '补仓成交' : '首买成交'), ...(add
      ? [next('holding', '补仓到期未成交'), next('exitPending', '风控优先退出')] : [next('flat', '到期未成交')])],
    loop: '等待撮合',
  };
}

function holdingState(context, events, levels, fact) {
  const { clock, portfolio, market, reservedBuyWindow } = context;
  const { exitStyle, target } = levels;
  const trail = exitStyle === 'trail';
  const activated = events.find(e => e.type === 'threshold' && e.key === 'arm');
  const today = portfolio.lastBuyDay === clock.dayIndex;
  const reason = fact || (today ? '买入当日暂停卖出' : reservedBuyWindow ? '本窗买入优先'
    : activated ? '收盘 ' + price(market.lastKnown) + ' < 激活价 ' + price(activated.target) : '持仓中，未触发退出');
  const plan = today || clock.barIndex === clock.barCount - 1 ? '下一交易日重算卖出条件'
    : trail ? '可评估时收盘 ≥ ' + price(target) + ' 启动跟踪'
    : '止盈目标 ' + price(target) + '，按规则评估卖出';
  const extension = context.config.risk.betaExtension && trail;
  const routes = extension ? [next('exitPending', '达标但未满足延续条件'), next('tracking', '达标且符合日内高点条件')] : trail ? [next('tracking', '收盘达到激活价')] : [...exits];
  if (exitStyle === 'split' && portfolio.shares >= 200) routes.unshift(next('tracking', '部分止盈后跟踪'));
  if (hasAddLevel(context)) {
    const gate = addGate(context) || entryGate(context);
    const level = addLevel(context);
    if (level > 0) routes.push(next('addPending', gate ? '限制解除且补仓单生效' : '补仓参考 ' + price(level) + '，委托生效'));
  }
  routes.push(next('exitPending', '风控或到期退出'));
  return { node: 'holding', reason, plan: extension ? plan.replace('启动跟踪', '检查是否延续') : plan, next: routes, loop: '继续持仓' };
}

function trackingState(context, events, levels, fact) {
  const trigger = events.find(e => e.type === 'triggered');
  const close = price(context.market.lastKnown);
  const { trail } = levels;
  const reason = trigger ? '收盘 ' + close + ' ≥ 激活价 ' + price(trigger.target)
    : fact || '收盘 ' + close + '，跟踪中';
  return {
    node: 'tracking', reason: trigger && context.state.cycle.extension ? reason+'，通过日内高点检查' : reason,
    plan: context.clock.barIndex === context.clock.barCount - 1 ? '暂停补仓，下一交易日重算退出条件'
      : trail >= .01 ? '暂停补仓，收盘 ≤ ' + price(lastTriggerPrice(trail)) + ' 触发退出' : '暂停补仓，跟踪收盘峰值',
    next: [next('exitPending', '回撤、到期或风控'), ...(context.config.risk.betaTailCapATR > 0
      ? [next('flat', '止盈限价清仓且无需冷却')] : [])], loop: '继续跟踪',
  };
}

function pendingExit(context, levels, reason, block) {
  const { market, state, portfolio, clock } = context;
  const decided = !!state.cycle.exitReason;
  const label = exitNames[reason] ?? '退出';
  const breached = reason === 'trail_exit' && levels.trail !== null && market.lastKnown <= levels.trail;
  const justDecided = reason === 'target_exit' && context.state.cycle.extension && !block && context.state.cycle.tailSince == null;
  if (justDecided) return { node:'exitPending', reason:'已达目标，未通过日内高点检查', plan:'下一可卖窗口申请全部卖出', next:exits, loop:'等待兑现' };
  const why = decided ? label + '，' + (block || '尚未成交')
    : breached ? '收盘 ' + price(market.lastKnown) + ' ≤ 退出价 ' + price(lastTriggerPrice(levels.trail)) : '收盘满足' + label + '条件';
  const plan = !decided ? '待下一窗评估，尚未提交退出单'
    : portfolio.lastBuyDay >= clock.dayIndex ? '买入当日锁定，待可卖时退出' : '下一窗口继续尝试退出';
  return { node: 'exitPending', reason: why, plan, next: exits, loop: '等待退出' };
}

export function describeState(context, events) {
  const { portfolio, state, clock } = context;
  const fill = events.find(e => e.type === 'filled');
  const sold = fill && fill.sellableBefore !== undefined;
  const signal = sold && events.find(e => e.type === 'signal' && e.orderId === fill.orderId);
  const block = blockReason(events.findLast(e => e.type === 'blocked'));
  const kind = sold ? exitNames[signal?.reason] ?? '卖出' : portfolio.cycle?.buys > 1 ? '补仓' : '首买';
  const fact = fill ? kind + '成交 ' + price(fill.price) + ' × ' + fill.qty + ' 股' : block;
  if (context.pending) return pendingBuy(context, events);
  if (!portfolio.shares) return emptyState(context, fact);
  const levels = exitLevels(context);
  // 下一窗开头的风险判断只在日内可用当前收盘预览。跨日须等更新后的参考价、ATR 和账本。
  const reason = state.cycle.exitReason || (clock.barIndex + 1 < clock.barCount && exitReasonAt(context, levels));
  if (reason) return pendingExit(context, levels, reason, block);
  if (levels.trail !== null) return trackingState(context, events, levels, fact);
  return holdingState(context, events, levels, fact);
}
