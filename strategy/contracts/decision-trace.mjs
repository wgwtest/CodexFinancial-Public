// 插件声明阈值的语义，平台负责确定时点、委托状态和成交事实。
import { createStateGraph } from './state-graph.mjs';
import { freezeTree } from './rule-set.mjs';

export const DECISION_SCHEMA = 'DecisionTrace/v1';

export function createDecisionTrace(ruleSet, config) {
  const declaration = ruleSet.decisionLines;
  const lines = structuredClone(typeof declaration === 'function' ? declaration(config) : declaration ?? []);
  const ids = new Set();
  if (!Array.isArray(lines) || ((lines.length || ruleSet.observeDecision !== undefined) &&
      typeof ruleSet.observeDecision !== 'function')) {
    throw new Error('决策线必须声明描述和观察函数');
  }
  for (const line of lines) {
    if (!line || line.id === 'time' || typeof line.id !== 'string' || !/^[a-z][a-zA-Z0-9_]{0,31}$/.test(line.id ?? '') || ids.has(line.id) ||
        !['entry', 'add', 'target', 'exit', 'cost'].includes(line.role) ||
        typeof line.label !== 'string' || !line.label.trim() || typeof line.description !== 'string' || !line.description.trim()) {
      throw new Error('决策线定义重复或无效');
    }
    ids.add(line.id);
  }
  const trace = { schema: DECISION_SCHEMA, lines, windows: [] };
  const observer = createStateGraph(ruleSet);
  if (observer) trace.stateGraph = observer.graph;
  function observe(context, end, firstEvent) {
    const { clock, portfolio, market, state } = context;
    const view = ruleSet.observeDecision?.(Object.freeze({
      ...context, state: freezeTree(structuredClone(state)), runtime: undefined,
    })) ?? {};
    const { levels = {}, notes = [] } = view;
    if (!Array.isArray(notes) || notes.some(n => typeof n !== 'string') ||
        typeof levels !== 'object' || !levels || Array.isArray(levels) ||
        Object.entries(levels).some(([k, v]) => !ids.has(k) || !Number.isFinite(v) || v <= 0)) {
      throw new Error('决策线数值或说明无效');
    }
    // end 只作为索引。信号和观察函数均不接收待撮合窗口行情。
    const row = { time: end, start: clock.stamp, knownUntil: clock.knownUntil, firstEvent,
      shares: portfolio.shares, sellable: portfolio.sellableShares, lastKnown: market.lastKnown,
      levels: { ...levels }, notes: [...notes] };
    trace.windows.push(row);
    return row;
  }
  return { trace, observe, close: observer?.close };
}
