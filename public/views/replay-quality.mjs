import { esc, num } from '../state/format.mjs';

// 只读当前归档的统计范围，预热期单独计算。旧回放没有的字段不补算。
export function replayQuality(replay) {
  const audit = replay?.provenance;
  if (!audit?.quality) return '';
  const { rangeDifferences, quality } = audit;
  const inRun = date => date >= replay.from && date <= replay.to;
  const rows = rangeDifferences.filter(d => inRun(d.date));
  const volumes = quality.volumeDifferences.filter(d => inRun(d.date));
  const missing = quality.missingBenchmark.filter(inRun);
  const table = (label, columns, lines) => lines.length ? `
    <details><summary>${label} · ${lines.length} 天</summary>
    <table><thead><tr>${columns.map(c => '<th>' + c + '</th>').join('')}</tr></thead>
    <tbody>${lines.map(line => '<tr>' + line.map(v => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('')}</tbody></table>
    </details>` : '';
  const count = new Set([...rows.map(d => d.date), ...volumes.map(d => d.date), ...missing]).size;
  return `<button type="button" class="audit-link" popovertarget="replay-audit">行情核对${count ? ' · ' + count + ' 天有差异' : ''}</button>
    <section id="replay-audit" popover="auto" aria-label="行情核对">
      <header>行情核对<button type="button" popovertarget="replay-audit" popovertargetaction="hide">关闭</button></header>
      <p>${esc(replay.symbol)}　${esc(replay.from)} 至 ${esc(replay.to)} · 不含预热期</p>
      <p>按分时数据模拟成交。日线出现的最高价或最低价，未必出现在分时记录中。差异天数按日期去重。</p>
      ${table('日线与分时价格范围', ['日期', '日低', '分时低', '日高', '分时高'],
        rows.map(r => [r.date, num(r.low), num(r.lower), num(r.high), num(r.upper)]))}
      ${table('成交量差异', ['日期', '日线（股）', '分时合计（股）'],
        volumes.map(r => [r.date, r.volume, r.aggregate]))}
      ${table('缺少对照指数', ['日期'], missing.map(date => [date]))}
      <p>${quality.riskFlagsAvailable ? '已检查风险警示字段' : '原行情缺少风险警示字段，按普通交易日模拟'}。这里只核对同一数据源。</p>
    </section>`;
}
