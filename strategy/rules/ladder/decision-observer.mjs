// 解释当前窗口可用的阈值。无下单、成交或状态写入权限。
import { entrySignal, entryGate, hasAddLevel, addLevel, addGate, addSignalBlock, exitLevels, lastTriggerPrice } from './conditions.mjs';

export function decisionLines({ risk }) {
  const tracking = risk.betaExit === 'trail' && (risk.betaCounterExit ?? 'trail') === 'trail';
  return [
    { id: 'entry', role: 'entry', label: '首买阈值', description: '空仓时的首买参考阈值，仍受采样和风控约束' },
    { id: 'add', role: 'add', label: '补仓阈值', description: '持仓后的下一档补仓阈值，触及不代表已挂单' },
    { id: 'target', role: 'target', label: risk.betaExtension ? '达标检查' : tracking ? '跟踪激活' : '止盈目标', description: risk.betaExtension ? '收盘达标后检查延续条件，否则下一窗退出' : '跟踪模式下需窗口收盘达到此价才能启动跟踪' },
    { id: 'trail', role: 'exit', label: '跟踪退出', description: '跟踪阶段按上一窗口收盘判断，低于或等于此价时触发退出' },
    { id: 'average', role: 'cost', label: '持仓均价', description: '持仓按股数加权，按公司行为调整，不含手续费' },
  ];
}

export function observeDecision(context) {
  const { config: { rules }, state, market, clock, portfolio, pending, reservedBuyWindow } = context;
  const { cycle } = state;
  const levels = {}, notes = [];
  const note = message => { if (message) notes.push(message); };
  if (portfolio.shares) {
    const { trail, target, exitStyle } = exitLevels(context);
    const average = portfolio.priceSum / portfolio.shares;
    if (average > 0) levels.average = average;
    if (cycle.exitReason) {
      note('等待退出成交');
      return { levels, notes };
    }
    if (trail !== null) {
      if (trail >= .01) levels.trail = lastTriggerPrice(trail);
      note('跟踪中，暂停补仓');
      return { levels, notes };
    }
    levels.target = target;
    if (portfolio.lastBuyDay >= clock.dayIndex) note('买入当日策略暂停卖出和激活');
    else if (reservedBuyWindow) note('买入优先，暂停止盈判断');
    else if (exitStyle === 'trail') note(context.config.risk.betaExtension ? '按窗口收盘判断兑现或跟踪' : '按窗口收盘判断激活');
    if (hasAddLevel(context)) {
      const value = addLevel(context);
      if (value > 0) levels.add = value;
    }
  } else if (rules.betaEntry === 'priorBand') {
    const signal = entrySignal(rules, market.feature, market.day, []);
    if (signal) levels.entry = signal.limit;
    else note(market.feature.warm ? '首买价格或趋势条件未满足' : '历史样本不足');
  }
  const gate = pending ? '买单等待撮合' : clock.dayIndex <= portfolio.lastExitDay ? '当日卖出后不再入场'
    : !portfolio.shares && (state.lossReentry || clock.dayIndex <= state.cooldownUntil) ? '冷却或等待恢复'
    : entryGate(context) || (portfolio.shares ? addGate(context) : null);
  if (gate) note(gate);
  else if (clock.slot === undefined) note('非买入评估窗口');
  else if (portfolio.shares) {
    const known = market.day.b.slice(0, clock.slot);
    const price = known.at(-1)?.c ?? market.day.reference;
    note(known.length ? '取 ' + known.at(-1).stamp.slice(11, 16) + ' 收盘' : '取当日参考价');
    const block = addSignalBlock(context, known, price, addLevel(context));
    note(block || '补仓采样价 ' + price.toFixed(2));
  } else if (rules.betaEntry !== 'priorBand' && !entrySignal(rules, market.feature, market.day, market.day.b.slice(0, clock.slot))) {
    note('入场信号未满足');
  }
  return { levels, notes };
}
