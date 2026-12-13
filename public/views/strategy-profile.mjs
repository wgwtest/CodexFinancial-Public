import { esc, icon, beijingTime } from '../state/format.mjs';

export function profileMarkup(scheme) {
  const p=scheme.profile;
  const header='<header><h2 id="dialog-title">'+esc(scheme.id)+' v'+esc(scheme.version)+' · 策略说明</h2><button class="icon-button" data-close aria-label="关闭">'+icon('close')+'</button></header>';
  if (!p) return header+'<p>当前配置尚未登记或参数已改变。请重新核对规则与验证记录。</p>';
  const groups=new Map();
  for(const f of p.fields){
    if(!groups.has(f.section))groups.set(f.section,[]);
    groups.get(f.section).push(f);
  }
  const fields=Array.from(groups,([section,items])=>'<details><summary>'+esc(section)+' <small>'+esc(items[0].source)+' · '+items.length+' 项</small></summary>'+
    items.map(f=>'<div class="spec-field"><code>'+esc(f.group+'.'+f.key)+'</code><b>'+esc(JSON.stringify(f.value))+'</b><span>'+esc(f.tuning)+' · '+(f.declared?'配置':'默认')+'</span></div>').join('')+'</details>').join('');
  return header+'<article class="strategy-spec">'+
    '<section><strong>'+esc(p.family)+'</strong><p>'+esc(p.status)+'</p><p>首次登记 · '+beijingTime(p.registeredAt)+' 北京时间 · '+esc(p.timeSource)+'</p></section>'+
    '<h3>对照方案 · '+esc(p.parent)+'</h3><p>'+esc(p.change)+'</p>'+
    '<h3>算法依据</h3><p>项目自研组合。回落买入假设价格会反弹。<a href="https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr" target="_blank" rel="noopener noreferrer">14 日 ATR</a> 衡量波动，不预测方向。退出借鉴<a href="https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/chandelier-exit" target="_blank" rel="noopener noreferrer">吊灯止损</a>，采用收盘峰值与自选倍数。具体门槛均需实验检验。</p>'+
    '<h3>验证口径</h3><p>'+esc(p.standard)+'</p><p>'+esc(p.evidence)+'</p>'+
    '<h3>参数清单 · '+p.fields.length+' 项</h3><p>点击分组查看参数名、当前值及调参方式。未启用项不参与当前决策。修改参数需要新版本重新验证。</p>'+
    fields+'<h3>决策顺序</h3><dl>'+p.steps.map(([label,text])=>'<dt>'+esc(label)+'</dt><dd>'+esc(text)+'</dd>').join('')+'</dl>'+
    '<p>当前策略文件 · '+esc(scheme.file)+' · 参数指纹 '+esc(p.fingerprint.slice(0,12))+'<br>历史回放以运行时配置为准。交易单位与 T+1 固定，成本和成交假设按证据校准。</p></article>';
}
