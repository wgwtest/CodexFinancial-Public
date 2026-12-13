// 只读状态投影。拓扑、计划和转移条件由规则声明，来路和账本数值由引擎记录。
import { freezeTree } from './rule-set.mjs';

export const STATE_GRAPH_SCHEMA = 'StrategyStateGraph/v1';

function text(value, allowEmpty = false) {
  if (typeof value !== 'string' || (!value.trim() && !(allowEmpty && value === ''))) {
    throw new Error('策略状态说明必须是有效文本');
  }
  return value;
}

export function createStateGraph({ stateGraph, describeState }) {
  if (stateGraph === undefined && describeState === undefined) return null;
  if (typeof describeState !== 'function' || !Array.isArray(stateGraph?.nodes) || !stateGraph.nodes.length) {
    throw new Error('策略状态图必须同时提供节点和收盘观察函数');
  }
  const ids = new Set();
  const nodes = Array.from(stateGraph.nodes, item => {
    const id = item?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id) || ids.has(id)) {
      throw new Error('策略状态节点 ID 重复或无效');
    }
    ids.add(id);
    return { id, label: text(item.label) };
  });
  const graph = freezeTree({ schema: STATE_GRAPH_SCHEMA, nodes });
  let current = null, previous = null;

  function close(row, context, events) {
    // 同一个时间戳可能既是收盘又是下一窗开盘，不能按时间字符串筛选事件。
    const observed = freezeTree(structuredClone(events.slice(row.firstEvent, row.endEvent)));
    const view = Object.freeze({ ...context, state: freezeTree(structuredClone(context.state)), runtime: undefined });
    const result = describeState(view, observed);
    if (!ids.has(result?.node) || !Array.isArray(result.next)) {
      throw new Error('当前状态节点或可选转移无效');
    }
    const { node, reason, plan, loop } = result;
    const next = Array.from(result.next, edge => {
      if (!ids.has(edge?.to)) throw new Error('状态转移指向未声明的节点');
      return { to: edge.to, condition: text(edge.condition) };
    });
    if (node !== current) {
      previous = current;
      current = node;
    }
    const { shares, priceSum } = context.portfolio;
    row.after = { node, previous, reason: text(reason), plan: text(plan), next, loop: text(loop, true),
      shares, average: shares ? priceSum / shares : null };
  }
  return { graph, close };
}
