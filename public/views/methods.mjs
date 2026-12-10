// 方法实验室视图：展示可替换的方法模块及其接入状态。
// 只读取状态并输出标记，不拼接接口地址，也不修改状态。
import { esc } from '../state/format.mjs';

export function methodsPage(state) {
  const cards = state.boot.methods.map((m, i) =>
    `<section class="panel method-card"><div class="method-top"><span class="method-number">METHOD / 0${i + 1}</span><span class="badge ${m.state}">${m.label}</span></div><h2>${esc(m.name)}</h2><span class="model-version">${esc(m.version)}</span><p>${esc(m.description)}</p><div class="method-source">${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.source)} ↗</a>` : esc(m.source)}</div></section>`).join('');
  return `<div class="notice">方法是可替换的模块，接入与验证是两步。未运行的方法不展示预测成绩；不同目标、不同数据集的结果不直接排名。</div><div class="method-grid">${cards}</div><section class="panel note-box" style="margin-top:20px"><h2 style="font-size:14px">统一记录，独立检验</h2><p class="model-info">每个方法提供相同字段：输入截点、目标时刻、基准价、方向、终点价、区间与依据。保存后追加真实结果，计算同口径误差。更换方法不会改写之前的预测。</p><p class="model-info">基线方法可在合成示例和下载的市场行情上复算，人工记录只保存在本机。</p></section>`;
}
