// 方案清单视图：列出策略文件目录中的全部策略文件、当前加载项与已保存回放。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
import { capitalLabel, esc, beijingTime, newestSchemes } from '../state/format.mjs';

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = value => (value > 0 ? '+' : '') + money.format(value);

function runRow(run) {
  const timing = run.timing?.delay === undefined ? '' : ` · 下单时点 +${run.timing.delay}`;
  const scope = `${esc(run.from)} — ${esc(run.to)}${timing}${run.createdAt ? ` · 运行于 ${beijingTime(run.createdAt)}` : ''}`;
  const m = run.metrics;
  const result = !run.demo
    ? `扣费收益 ${signed(m.liquidationReturnPct)}% · 最大回撤 ${money.format(m.maxDDPct)}% · 最高投入 ${money.format(m.maxDeployed)} 元`
    : '预置回放';
  const capital = m.capital;
  return `<li><button type="button" class="scheme-run" data-run="${esc(run.id)}" title="在走势页打开此回放"><b>${capitalLabel(capital)}</b><span class="scheme-run-scope">${scope}</span><span class="scheme-run-result">${result}</span></button></li>`;
}

function schemeCard(scheme, runs) {
  const badge = !scheme.valid ? '<span class="badge failed">校验未通过</span>'
    : scheme.active ? '<span class="badge record">当前加载</span>'
      : '<span class="badge planned">候选</span>';
  const meta = scheme.valid
    ? `首次登记 · ${beijingTime(scheme.profile?.registeredAt)} 北京时间 · 规则集 ${scheme.ruleSet}`
    : scheme.file;
  const error = scheme.valid ? '' : `<p class="scheme-error">${esc(scheme.error)}</p>`;
  const replay = runs.length
    ? `<div class="scheme-runs"><span class="scheme-runs-label">当前证券已保存回放 ${runs.length} 个</span><ul>${runs.map(run => runRow(run)).join('')}</ul></div>`
    : '<p class="scheme-empty">当前证券没有该方案的已保存回放。</p>';
  return `<section class="panel scheme-card"><div class="scheme-top"><span class="scheme-file">${esc(scheme.file)}</span>${badge}</div><h2>${esc(scheme.id ?? scheme.file)}${scheme.version ? ' v' + esc(scheme.version) : ''}</h2><span class="model-version">${esc(meta)}</span>${error}${scheme.valid ? `<div><button type="button" class="spec-open" data-spec="${esc(scheme.file)}">策略说明</button></div>` : ''}${replay}</section>`;
}

/** 方案页：只读清单，不提供设为默认。 */
export function schemesPage(state) {
  const schemes = state.schemes;
  if (!schemes) return '<div class="notice">正在读取方案目录…</div>';
  if (schemes.error) return `<div class="notice">方案目录不可用：${esc(schemes.error)}</div>`;
  const runs = state.boot.strategyRuns ?? [];
  const cards = newestSchemes(schemes.strategies).map(scheme => schemeCard(scheme,
    runs.filter(run => run.strategy === scheme.id && run.version === scheme.version))).join('');
  const detached = runs.filter(run => !schemes.strategies.some(s => run.strategy === s.id && run.version === s.version));
  const history = detached.length ? '<section class="panel scheme-card"><h2>已归档策略</h2><ul>' +
    detached.map(run => runRow(run)).join('') + '</ul></section>' : '';
  const invalid = schemes.strategies.filter(scheme => !scheme.valid).length;
  const summary = `共 ${schemes.strategies.length} 个策略文件，当前加载 ${schemes.active}` +
    (invalid ? `，${invalid} 个校验未通过` : '') + '。';
  return `<div class="notice">${esc(summary)}在「走势」页可选择策略、输入人民币本金并运行回测。点击下方回放可查看历史结果。策略文件由服务加载，界面不提供「设为默认」。</div><div class="scheme-grid">${cards}${history}</div>`;
}
