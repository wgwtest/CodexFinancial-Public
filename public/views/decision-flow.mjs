import { esc } from '../state/format.mjs';

const symbols={pass:'✓',stop:'×',idle:'·',info:'i',warn:'!',now:'●'};
const labels={pass:'通过',stop:'未通过',idle:'待评估或未执行',info:'说明',warn:'风险提示',now:'当前状态'};

export function flowDiagram(flow, selected) {
  const nodes=[];
  const node=(item, key)=>{
    nodes.push([key,item]);
    return `<button type="button" class="wf-node wf-${item.status}" data-gate="${key}" aria-label="${esc(item.title+' · '+labels[item.status]+' · '+item.value)}">
      <i>${symbols[item.status]}</i><span>${esc(item.title)}</span><b>${esc(item.value)}</b></button>`;
  };
  const map=(steps,prefix)=>steps.map((s,i)=>node(s,prefix+i)).join('');
  const graph=`<div class="wf-map" role="group" aria-label="逐窗决策流程">
    <div class="wf-start">${map(flow.checks,'c')}</div>
    <div class="wf-split">${flow.branches.map((b,i)=>`<section><h4>${esc(b.name)}</h4>${map(b.steps,'b'+i+'-')}</section>`).join('')}</div>
    <div class="wf-end">${node(flow.result,'result')}</div>
    <div class="wf-next">${map(flow.next,'n')}${flow.loop?'<span>↻ '+esc(flow.loop)+'</span>':''}</div>
  </div>`;
  const pick=nodes.find(([key])=>key===selected)??nodes.find(([,n])=>n.status==='stop' && n.title==='达标分流')??nodes.find(([,n])=>n.status==='stop')??nodes.find(([key])=>key==='result');
  return {graph,nodes:new Map(nodes),pick};
}

export function bindFlow(container,flow,expanded,onSize) {
  const {graph,nodes,pick}=flowDiagram(flow);
  container.innerHTML=`<div class="wf-tools"><strong>决策流程</strong><span>✓ 通过　× 未通过　· 未执行</span>
     <button type="button" data-zoom>${expanded?'缩小':'放大'}</button></div>
    ${graph}<div class="wf-explanation" aria-live="polite"></div>`;
  function select(key) {
    for(const el of container.querySelectorAll('[data-gate]'))el.setAttribute('aria-pressed',String(el.dataset.gate===key));
    const item=nodes.get(key);
    container.querySelector('.wf-explanation').innerHTML='<strong>'+esc(item.title)+'</strong>'+esc(item.detail);
  }
  select(pick[0]);
  container.onclick=e=>{
    const gate=e.target.closest('[data-gate]');
    if(gate)select(gate.dataset.gate);
    if(e.target.closest('[data-zoom]')){
      expanded=!expanded;
      onSize(expanded);
      container.querySelector('[data-zoom]').textContent=expanded?'缩小':'放大';
    }
  };
}
