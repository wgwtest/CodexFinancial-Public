// 只读归档投影。分支为并行检查，受理、成交和下一步严格取自事件与窗末快照。
const money = n => Number.isFinite(n) ? n.toFixed(2) : '—';
const step = (title, value, status, detail) => ({ title, value, status, detail });
const check = ok => ok ? 'pass' : 'stop';
const waiting = (title, why) => step(title, '未评估', 'idle', why);

export function ladderFlow({ facts, config, sessions }) {
  const { decisionTrace: trace, events } = facts;
  if (!trace?.stateGraph || !config?.rules || !config.risk || !events || !sessions) return;
  const { rules:r, risk:k } = config;
  const days = new Map(sessions.map((d,i) => [d.date, i]));
  const labels = new Map(trace.stateGraph.nodes.map(n => [n.id,n.label]));
  const rows = {};
  let first, last, stage = 0, activation, activationClose, high, path;
  for (const row of trace.windows) {
    const { after:a, levels:l, time, notes } = row;
    if (!a) return;
    const date = time.slice(0,10), day = days.get(date);
    if (day === undefined) return;
    const ev = events.slice(row.firstEvent,row.endEvent);
    const fill = ev.find(e=>e.type==='filled');
    const sold = fill && fill.sellableBefore !== undefined;
    const order = ev.find(e=>e.type==='signal');
    const submitted = ev.find(e=>e.type==='submitted');
    const refused = ev.find(e=>e.type==='blocked');
    const arm = ev.find(e=>e.type==='triggered');
    const test = ev.find(e=>e.type==='threshold');
    if (high?.date!==date) high={date,value:0};
    high.value=Math.max(high.value,row.high);
    if (arm) {
      activation = arm.target;
      activationClose = row.close;
      path = { high:high.value, extend:a.node==='tracking' };
    }
    const held = row.shares > 0;
    const age = day - first, gap = day - last;
    const buy = [], sell = [], checks = [];
    const note = notes.join(' · ') || a.reason;
    const activated = Number.isFinite(activation);
    const tracking = activated && (!k.betaExtension || path.extend);
    const riskExit = ['loss_exit','time_exit','account_loss_exit'].includes(order?.reason);
    checks.push(step(held?'期初持仓':'期初空仓',row.shares+' 股','pass',
      row.start+' · 可卖 '+row.sellable+' 股。'+(held?'首仓 '+sessions[first]?.date+'，上次买入 '+sessions[last]?.date:'仅使用窗初已知信息。')));
    checks.push(step('风险与期限',riskExit?'退出优先':held ? '已过 '+age+' 日':'空仓',riskExit?'warn':held?'info':'idle',
      '普通持仓期限 '+k.betaMaxHold+' 个交易日，亏损检查从第 '+k.betaDamageMinAge+' 日起，阈值 '+money(k.betaStopPct*100)+'%。'+
      (riskExit?'本窗已发出退出信号。':'按归档风控结果执行。')+' '+a.reason));
    const pending = notes.includes('买单等待撮合');
    if (held) {
      const open = !l.trail && !notes.includes('等待退出成交') && !pending && !notes.includes('跟踪中，暂停补仓');
      const eligible = stage<r.betaWeights.length;
      const unlimited = r.betaAddUnlimited === true;
      const deadline = unlimited || age<=r.betaAddDeadline;
      const why = '首仓 '+sessions[first]?.date+' 计第 0 日，已过 '+age+' 个交易日。补仓不会重置计时。'+
        (unlimited?'本方案不设独立补仓期限，仍检查间隔、跌幅、急跌与预算。':
        '允许间隔 ≤ '+r.betaAddDeadline+' 日。'+(age>r.betaAddDeadline?'最后允许日 '+sessions[first+r.betaAddDeadline]?.date+'。':'')+
        '来自本地回测参数 betaAddDeadline。早期曾比较 16、32、42 日，未证明单一最优。');
      buy.push(step('补仓资格',open?(eligible?'已用 '+stage+'/'+r.betaWeights.length+' 档':'档位用尽'):(pending?'已有挂单':'暂停补仓'),
        open?check(eligible):'idle',note+'。含首仓共 '+r.betaWeights.length+' 档。'));
      buy.push(step('补仓期限',unlimited?'不设期限':age+' / '+r.betaAddDeadline+' 日',open&&eligible?check(deadline):'idle',why));
      buy.push(step('两次间隔',gap+' / '+r.betaAddSpacing+' 日',open&&eligible&&deadline?check(gap>=r.betaAddSpacing):'idle',
        '上次买入 '+sessions[last]?.date+'，至少间隔 '+r.betaAddSpacing+' 个交易日。'+note));
      const sample = notes.some(n=>n.startsWith('取 '));
      buy.push(step('跌幅与急跌',l.add?'参考 '+money(l.add):'未评估',sample?check(order?.side==='buy'):'idle',
        note+'。对比上次买价回落 '+money(r.betaAddPct*100)+'% 与 '+r.betaAddATR+' 倍日 ATR，取较大值。急跌保护 '+r.betaShockATR+' 倍 ATR。'));
    } else {
      buy.push(step('重新入场',a.node==='cooldown'?'冷却中':pending?'等待成交':'检查入场',a.node==='cooldown'?'warn':'info',
        '亏损退出冷却 '+k.betaCooldown+' 个交易日。恢复方式 '+k.betaReentry+'。'+note));
      buy.push(step('首仓评估',l.entry?'参考 '+money(l.entry):'无参考价',order?.side==='buy'?'pass':'idle',note));
    }
    const requested = order?.side==='buy';
    const noRoom = ['cash','risk_budget'].includes(refused?.reason);
    buy.push(step('资金与风险',noRoom?'受限':requested && submitted?'已受理':'未确认',
      noRoom?'stop':requested && submitted?'pass':'idle',
      '周期预算 '+money(k.betaCycleBudget*100)+'%，最高敞口 '+money(k.betaMaxExposure*100)+'%。'+
      (requested?'本次计划 '+order.qty+' 股。':'本窗无新增买入申请。')+a.reason));
    buy.push(step('买入委托',fill&&!sold?'成交 '+money(fill.price):a.node.endsWith('Pending')&&a.node!=='exitPending'?'等待撮合':
      order?.side==='buy'?(submitted?'已受理':'未挂出'):'未发新单',fill&&!sold?'pass':order?.side==='buy'?(submitted?'info':'stop'):'idle',
      (order?.side==='buy'?money(order.limit)+' 元 × '+order.qty+' 股。':'')+a.reason+'。'+note));
    if (!held) sell.push(waiting('卖出资格','窗初没有持仓。'+a.plan));
    else {
      sell.push(step('可卖检查',row.sellable+' 股',check(row.sellable>0),'窗初可卖数量。'+note));
      const target = test?.target ?? activation ?? l.target;
      sell.push(step('盈利目标',money(target),activated?'pass':test?'stop':'idle',
        (test?'本窗收盘 '+money(row.close)+(arm?' ≥ ':' < ')+money(target):activated?'激活时收盘 '+money(activationClose)+'，目标 '+money(target):note)+
        '。保本价加随持有期衰减的目标差价。'));
      sell.push(step('达标分流',k.betaExtension ? !activated?'日内高点':path.extend?'延续跟踪':'达标兑现' : (k.betaExit==='trail'?'直接跟踪':'限价止盈'),
        !activated?'idle':tracking?'pass':'stop',
        k.betaExtension ? (activated?'达标收盘 '+money(activationClose)+'，截至达标时日内高点 '+money(path.high)+'。':'')+
          '收盘与当时日高差不超过 '+money(k.betaHighTolerance??0)+' 元才跟踪，否则下一可卖窗口兑现。研究假设，未经前瞻检验。' : k.betaExit==='trail'?'该版本达标即进入跟踪，没有上涨延续性检查。':a.plan));
      sell.push(step('回落退出',l.trail?'≤ '+money(l.trail):arm && tracking?'已启动':'未启动',
        tracking?(a.node==='exitPending'?'warn':'info'):'idle',
        '收盘峰值减 '+k.betaTrailATR+' 倍日 ATR。'+(k.betaExtension?'最低触发线为首次达标目标，随后只上移，除权息另调。':k.betaProtectTail?'启用保本触发下限。':'')+'触发后仍需等待撮合。'+a.plan));
      const limit = order?.side==='sell'&&order.orderType==='limit';
      sell.push(step('卖出委托',sold?'成交 '+money(fill.price):limit?(submitted?'已受理 ':'被拒 ')+money(order.limit):
        order?.side==='sell'?'市价退出':'未发新单',sold?'pass':limit&&!submitted?'stop':submitted&&limit?'info':'idle',
        (limit?'计划限价 '+money(order.limit)+'。':'')+(refused?.upper?'本日上限 '+money(refused.upper)+'。':'')+
        (k.betaTailCapATR?'跟踪限价距离 '+k.betaTailCapATR+' 倍激活日 ATR。':'不设额外跟踪限价。')+a.reason));
    }
    rows[time]={ checks, branches:[{name:held?'补仓路径':'入场路径', steps:buy},{name:'退出路径', steps:sell}],
      result:step(labels.get(a.node),a.reason,'now',a.plan), next:a.next.map(n=>step(labels.get(n.to),'可能转入','idle',n.condition)),
      loop:a.loop };
    if (fill&&!sold) { if (!stage) first=day; stage++; last=day; }
    if (sold&&!a.shares) { stage=0; activation=activationClose=first=last=undefined; }
  }
  return {schema:'DecisionFlow/v1',rows};
}
