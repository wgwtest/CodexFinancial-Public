import {shell,overview,ledger} from './desk-layout.js';
import {chartMarkup,mountChart,destroyChart} from './market-chart.js';
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=(v,d=2)=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(d):'—',percent=v=>v===null||v===undefined?'—':(v*100).toFixed(2)+'%',time=v=>v?.slice(11,16)||'—';
const icons={grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',list:'<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',flask:'<path d="M9 3h6m-5 0v6L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10"/>',wallet:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-6 5h6M7 5V3h11"/>',plus:'<path d="M12 5v14M5 12h14"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5M5 7a8 8 0 0 1 13-2l2 2M4 17l2 2a8 8 0 0 0 13-2"/>',arrow:'<path d="M4 12h15m-5-5 5 5-5 5"/>',target:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',line:'<path d="M3 18l5-6 5 3 8-11M3 21h18"/>',shield:'<path d="M12 3l8 4v6c0 5-8 9-8 9s-8-4-8-9V7zM8 12l3 3 5-6"/>',close:'<path d="M6 6l12 12M18 6 6 18"/>',file:'<path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8M8 16h6"/>'};
const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||icons.grid}</svg>`;
const state={page:'overview',dataset:'replay',experiment:'five-hour',method:'zero',catalog:[],analysis:null,rangeFrom:'2026-01-01',rangeTo:'',rangePreset:'year',matched:true,tablePage:0,date:'',timeframe:'1h',showMA:false,showForecast:true,showBenchmark:true,showSector:true,relativeCompare:false,indexChoice:'market',candles:null,rows:[],bars:[],boot:null,allRows:[],modal:null};
const initialQuery=new URLSearchParams(location.search);
state.symbol=initialQuery.get('symbol')??'DEMO';
if(initialQuery.has('strategy')){
 state.strategyView=initialQuery.get('strategy');
 state.timeframe='1d';
}
const apiUrl=route=>{const url=new URL(route,location.origin);url.searchParams.set('symbol',state.symbol);return url;};
async function api(url,options){const r=await fetch(apiUrl(url),options),j=await r.json();if(!r.ok)throw Error(j.error||'请求失败');return j;}
const post=(url,body)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function toast(s){$('#toast').textContent=s;$('#toast').classList.add('visible');setTimeout(()=>$('#toast').classList.remove('visible'),3400);}
function direction(r){return r.direction===null?'<span class="direction flat">待评价</span>':`<span class="direction ${r.direction>0?'up':r.direction<0?'down':'flat'}">${r.direction>0?'↗ 偏涨':r.direction<0?'↘ 偏跌':'→ 持平'}</span>`;}
function result(r){return r.directionHit===null?'<span class="result wait">未评分</span>':`<span class="result ${r.directionHit?'hit':'miss'}">${r.directionHit?'✓ 方向正确':'× 方向错误'}</span>`;}
let loadGeneration=0;
async function load(){
 state.boot=await api('/api/bootstrap');state.catalog=(await api('/api/experiments')).experiments;
 document.title=state.boot.name+' · CodexFinancial';
 if(!state.boot.strategyRuns.some(run=>run.id===state.strategyView))state.strategyView='';
 if(!state.rangeTo){state.rangeTo=state.boot.snapshotDate;state.rangeFrom=state.boot.firstDate;}
 if(await loadRows())render();
}
async function loadRows(){
 const generation=++loadGeneration;
 if(state.page==='overview'&&state.strategyView){
  const [replay,overlay]=await Promise.all([api('/api/strategy-trades?'+new URLSearchParams({run:state.strategyView})),import('./trade-overlay.js')]);
  const params=new URLSearchParams({timeframe:state.timeframe,from:replay.from,until:replay.to,run:state.strategyView});
  const candles=await api('/api/candles?'+params);
  if(generation!==loadGeneration)return false;
  state.tradeReplay=replay;
  state.tradeOverlay=overlay;
  state.candles=candles;
  return true;
 }
 const query=new URLSearchParams({experiment:state.experiment,method:state.method,from:state.rangeFrom,to:state.rangeTo,matched:state.matched?'1':'0'});
 const analysis=await api('/api/experiment?'+query);
 const targets=analysis.rows.filter(r=>r.actual!==null&&/^\d{4}-\d{2}-\d{2}/.test(r.target)).map(r=>r.target.slice(0,10));
 const until=[state.rangeTo,...targets].sort().at(-1);
 const candles=await api('/api/candles?timeframe='+state.timeframe+'&from='+state.rangeFrom+'&until='+until);
 if(generation!==loadGeneration)return false;
 state.dataset=state.experiment==='journal'?'journal':state.experiment==='records'?'records':'replay';state.date=state.rangeTo;
 state.analysis=analysis;state.allRows=analysis.rows;state.rows=analysis.rows;state.candles=candles;return true;
}
async function refreshView(){try{if(await loadRows())render();}catch(e){toast(e.message);}}
function render(){
 destroyChart();
 const body=state.page==='methods'?methodsPage():state.page==='ledger'?ledger(state,table()):overview(state,chart(),state.strategyView?'':table());
 $('#app').innerHTML=shell(state,body);
 $('#refresh').onclick=()=>load().then(()=>toast('已重新读取本地研究文件')).catch(e=>toast(e.message));
 $('#new-record').onclick=openForm;
 $('#instrument-select').onchange=e=>{
  const url=apiUrl('/');
  if(e.target.value==='DEMO')url.searchParams.delete('symbol');
  else url.searchParams.set('symbol',e.target.value);
  location.assign(url);
 };
 document.querySelectorAll('[data-page]').forEach(el=>el.onclick=async()=>{state.page=el.dataset.page;await refreshView();});
 bindDashboard();mountChart(state);
}
function chart(){return chartMarkup(state);}
function table(){
 const total=state.allRows.length,pages=Math.max(1,Math.ceil(total/50));state.tablePage=Math.min(state.tablePage,pages-1);
 const rows=state.allRows.slice(state.tablePage*50,(state.tablePage+1)*50);
 return '<section class="panel table-panel"><header class="panel-header"><h2>逐次预测台账</h2><span class="badge replay">'+total+'条 · 每页50条</span></header><div class="table-wrap"><table><thead><tr><th>输入截点</th><th>目标时刻</th><th>方向</th><th>预测价</th><th>实际价</th><th>误差/分</th><th>评价</th></tr></thead><tbody>'+rows.map(r=>'<tr data-record-id="'+esc(r.id)+'" tabindex="0" role="button"><td class="mono">'+esc(r.origin.slice(5,16))+'</td><td class="mono">'+esc(r.target.slice(5,16))+'</td><td>'+direction(r)+'</td><td class="mono">'+num(r.point,3)+'</td><td class="mono">'+num(r.actual)+'</td><td class="mono">'+num(r.error===null?null:r.error*100)+'</td><td>'+result(r)+'</td></tr>').join('')+'</tbody></table></div><div class="table-footer"><span>原预测不覆盖；行情回放与本地记录分开。</span><div><button class="table-pager" data-table-page="'+(state.tablePage-1)+'" '+(state.tablePage===0?'disabled':'')+'>上一页</button> '+(state.tablePage+1)+' / '+pages+' <button class="table-pager" data-table-page="'+(state.tablePage+1)+'" '+(state.tablePage>=pages-1?'disabled':'')+'>下一页</button></div></div></section>';
}
function methodsPage(){return`<div class="notice">方法是可替换的模块，接入与验证是两步。未运行的方法不展示预测成绩；不同目标、不同数据集的结果不直接排名。</div><div class="method-grid">${state.boot.methods.map((m,i)=>`<section class="panel method-card"><div class="method-top"><span class="method-number">METHOD / 0${i+1}</span><span class="badge ${m.state}">${m.label}</span></div><h2>${esc(m.name)}</h2><span class="model-version">${esc(m.version)}</span><p>${esc(m.description)}</p><div class="method-source">${m.url?`<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.source)} ↗</a>`:esc(m.source)}</div></section>`).join('')}</div><section class="panel note-box" style="margin-top:20px"><h2 style="font-size:14px">统一记录，独立检验</h2><p class="model-info">每个方法提供相同字段：输入截点、目标时刻、基准价、方向、终点价、区间与依据。保存后追加真实结果，计算同口径误差。更换方法不会改写之前的预测。</p><p class="model-info">基线方法可在合成示例和下载的市场行情上复算，人工记录只保存在本机。</p></section>`;}
function bindDashboard(){
 document.querySelectorAll('[data-timeframe]').forEach(el=>el.onclick=()=>{state.timeframe=el.dataset.timeframe;refreshView();});
 if($('#strategy-trade-select'))$('#strategy-trade-select').onchange=e=>{
  const next=e.target.value;
  if(next&&!state.boot.strategyRuns.some(run=>run.id===next))return;
  if(!state.strategyView&&next)state.timeframe='1d';
  state.strategyView=next;
  state.focusTradeTime=null;
  const url=new URL(location.href);
  if(next)url.searchParams.set('strategy',next);
  else url.searchParams.delete('strategy');
  history.replaceState(null,'',url);
  refreshView();
 };
 if($('#model-select'))$('#model-select').onchange=e=>{state.method=e.target.value;state.focusForecastId=null;state.tablePage=0;refreshView();};
 if($('#experiment-select'))$('#experiment-select').onchange=e=>{state.experiment=e.target.value;const x=state.catalog.find(x=>x.id===state.experiment);state.method=x.models.find(m=>m.available).id;state.matched=x.defaultMatched;state.focusForecastId=null;state.tablePage=0;refreshView();};
 document.querySelectorAll('[data-range]').forEach(el=>el.onclick=()=>{state.rangePreset=el.dataset.range;state.rangeTo=state.boot.snapshotDate;state.rangeFrom=state.rangePreset==='year'?state.boot.firstDate:state.rangePreset==='day'?state.rangeTo:state.rangeTo.slice(0,7)+'-01';state.focusForecastId=null;state.tablePage=0;refreshView();});
 for(const [id,field] of [['range-from','rangeFrom'],['range-to','rangeTo']])if($('#'+id))$('#'+id).onchange=e=>{state[field]=e.target.value;state.rangePreset='custom';state.focusForecastId=null;state.tablePage=0;refreshView();};
 if($('#matched-windows'))$('#matched-windows').onchange=e=>{state.matched=e.target.checked;state.tablePage=0;refreshView();};
 document.querySelectorAll('[data-record-id]').forEach(el=>{const act=()=>openDetail(state.allRows.find(r=>r.id===el.dataset.recordId));el.onclick=act;el.onkeydown=e=>{if(e.key==='Enter')act();};});
 document.querySelectorAll('[data-table-page]').forEach(el=>el.onclick=()=>{state.tablePage=Number(el.dataset.tablePage);render();$('.records-disclosure')?.setAttribute('open','');});
}
function openModal(content){const container=document.createElement('div');container.className='modal-backdrop';container.id='modal';container.innerHTML=`<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">${content}</section>`;document.body.append(container);state.modal=container;container.addEventListener('click',e=>{if(e.target===container)closeModal();});container.querySelector('[data-close]')?.addEventListener('click',closeModal);container.querySelector('input,button,textarea')?.focus();}
function closeModal(){state.modal?.remove();state.modal=null;$('#new-record')?.focus();}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal();if(e.key==='Tab'&&state.modal){const focus=[...state.modal.querySelectorAll('button,input,textarea,select,a[href]')].filter(x=>!x.disabled);if(e.shiftKey&&document.activeElement===focus[0]){e.preventDefault();focus.at(-1).focus();}else if(!e.shiftKey&&document.activeElement===focus.at(-1)){e.preventDefault();focus[0].focus();}}});
function openForm(){const origin=state.boot.quote.asOf.replace(' ','T').slice(0,16);openModal(`<header><h2 id="dialog-title">记录一份预测</h2><button class="icon-button" data-close aria-label="关闭">${icon('close')}</button></header><p class="dialog-sub">人工录入研究判断，不会运行模型。服务器保存实际记录时间；过去的目标会明确标为历史补录。</p><form id="forecast-form"><label class="field">记录方法<select name="method"><option value="manual">人工研究 · 记录 v1</option><option disabled>FinCast · 尚未接入</option><option disabled>Qlib + LightGBM · 尚未接入</option></select></label><div class="form-grid"><label class="field">输入数据截点（北京时间）<input type="datetime-local" name="origin" value="${origin}" required></label><label class="field">预测目标（北京时间）<input type="datetime-local" name="target" required></label></div><div class="form-grid"><label class="field">基准价格 / 元<input type="number" name="baseline" step="0.01" min="0.01" value="${state.boot.quote.price}" required></label><label class="field">方向判断<select name="direction"><option value="1">偏涨</option><option value="-1">偏跌</option><option value="0">持平</option></select></label></div><label class="field">预测终点价格 / 元（可选）<input type="number" name="point" step="0.001" min="0.001" placeholder="不填则只评分方向"></label><div class="form-grid"><label class="field">终点区间下限（可选）<input name="low" type="number" step="0.001" min="0.001"></label><label class="field">终点区间上限（可选）<input name="high" type="number" step="0.001" min="0.001"></label></div><label class="field">判断依据<textarea name="basis" placeholder="为什么判断下一阶段偏涨或偏跌？哪些变化会推翻判断？" required maxlength="4000"></textarea></label><label class="field">输入数据来源<input name="source" placeholder="行情来源、截图时间或文件名" required maxlength="500"><small>预填基准价来自 ${esc(state.boot.quote.asOf)} · ${esc(state.boot.quote.source)}。</small></label><div id="form-error" class="form-error" role="alert"></div><div class="dialog-actions"><button class="secondary" type="button" id="cancel-form">取消</button><button class="primary" type="submit">保存研究记录 ${icon('arrow')}</button></div></form>`);$('#cancel-form').onclick=closeModal;$('#forecast-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form),value=n=>f.get(n)===''?null:Number(f.get(n));const button=form.querySelector('[type="submit"]');button.disabled=true;try{const saved=await post('/api/records',{method:'manual',origin:f.get('origin'),target:f.get('target'),baseline:value('baseline'),direction:value('direction'),point:value('point'),low:value('low'),high:value('high'),basis:f.get('basis'),source:f.get('source')});closeModal();state.experiment='records';state.method='manual';state.matched=false;state.dataset='records';state.page='overview';await load();toast(saved.retrospective?'已保存为历史补录，未计作事前预测':'预测已保存到本地记录');}catch(err){$('#form-error').textContent=err.message;button.disabled=false;}};}
function openDetail(r){if(!r)return;const basis=Array.isArray(r.basis)?r.basis:[r.basis];openModal(`<header><h2 id="dialog-title">预测记录详情</h2><button class="icon-button" data-close aria-label="关闭详情">${icon('close')}</button></header><p class="dialog-sub">${esc(r.source)} · ${esc(r.methodName)}</p><div class="detail-id">${esc(r.id)}</div><div class="detail-values">${[['输入截点',r.origin],['目标时刻',r.target],['基准价格',num(r.baseline)],['预测终点',num(r.point,3)],['实际终点',num(r.actual)],['价格误差 / 分',num(r.error===null?null:r.error*100,2)]].map(([k,v])=>`<div>${k}<b style="font-size:${k.includes('时刻')||k.includes('截点')?'13':'23'}px">${esc(v)}</b></div>`).join('')}</div><div>${direction(r)} &nbsp; ${result(r)}</div><p class="detail-caption">终点区间：${num(r.low,3)} — ${num(r.high,3)} 元<br>${esc(r.intervalType??'未提供')}<br>${r.issued?(r.cohort==='records'?'实际记录时间：':'生成时间（非送达核验）：')+esc(r.issued):'事后回放，未声称在历史时刻发布'}</p><h3 style="font-size:12px">判断依据与数据边界</h3><ul class="detail-basis">${basis.map(x=>`<li>${esc(typeof x==='string'?x:JSON.stringify(x))}</li>`).join('')}</ul>${r.cohort==='records'&&r.actual===null?`<form id="evaluation-form"><h3 style="font-size:12px;margin-top:25px">到期后追加真实结果</h3><label class="field">实际终点价格<input name="actual" type="number" step="0.01" min="0.01" required></label><label class="field">实际价格来源<input name="source" required maxlength="500" placeholder="来源与报价时间"></label><div id="evaluation-error" class="form-error" role="alert"></div><button class="primary" type="submit">保存结果并评分</button></form>`:''}<div class="dialog-actions"><a class="secondary" href="${esc(apiUrl('/api/export'))}" download>导出界面新增记录</a><button class="primary" id="close-detail">关闭详情</button></div>`);$('#close-detail').onclick=closeModal;if($('#evaluation-form'))$('#evaluation-form').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await post('/api/evaluations',{forecastId:r.id,actual:Number(f.get('actual')),source:f.get('source')});closeModal();await load();toast('真实结果已追加，原预测保持不变');}catch(err){$('#evaluation-error').textContent=err.message;}};}
load().catch(e=>{$('#app').innerHTML=`<div class="initial"><h1>暂时无法读取研究数据</h1><p>${esc(e.message)}</p><p>请确认本地服务正在运行，再刷新页面。</p></div>`;});

document.addEventListener('forecast-detail',e=>openDetail(state.allRows.find(r=>r.id===e.detail.id)));

document.addEventListener('chart-view-change',()=>render());
