// 页面外壳与导航：顶栏、证券选择和页面切换。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
import { esc, num } from '../state/format.mjs';

const PAGES = { overview: '走势', ledger: '预测台账', schemes: '方案', methods: '方法实验室' };

export function shell(state, body, controls = '') {
  const b = state.boot;
  const instruments = b.instruments.map(i =>
    `<option value="${esc(i.symbol)}" ${b.symbol === i.symbol ? 'selected' : ''} ${i.available ? '' : 'disabled'}>${esc(i.name)}${i.symbol === 'DEMO' ? '' : ' ' + esc(i.symbol)}${i.available ? '' : ' · 待下载'}</option>`).join('');
  const nav = Object.entries(PAGES).filter(([id]) => !b.archiveOnly || id !== 'ledger').map(([id, title]) =>
    `<button data-page="${id}" class="${state.page === id ? 'active' : ''}" ${state.page === id ? 'aria-current="page"' : ''}>${title}</button>`).join('');
  const heading = state.page === 'overview' ? '' : `<h1 class="page-heading">${PAGES[state.page]}</h1>`;
  return `<div class="shell chart-shell">
    <header class="appbar${controls ? ' has-backtest' : ''}">
      <div class="stock-heading"><select id="instrument-select" aria-label="选择行情">${instruments}</select>${controls ? '' : `<b class="compact-price">${num(b.quote.price)}</b><span class="compact-change">${num(b.quote.change)}%</span><span class="snapshot-tag" title="${esc(b.quote.asOf)} 北京时间；${esc(b.quote.source)}">${b.synthetic ? '合成行情' : '历史行情'} · ${esc(b.quote.asOf.slice(5, 16))}</span>`}</div>
      ${controls}
      <nav class="desk-nav" aria-label="主要导航">${nav}</nav>
      <div class="desk-actions"><button id="refresh" class="secondary" aria-label="重新读取本地数据" title="重新读取本地数据">刷新</button><button id="new-record" class="primary">＋ 记录预测</button></div>
    </header>
    <main class="main ${state.page === 'overview' ? 'chart-first' : 'secondary-page'}">${heading}${body}</main>
  </div>`;
}
