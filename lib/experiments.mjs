import {readData, summary} from './data.mjs';
import {buildModels} from './models.mjs';

const modelCache=new WeakMap();
function modelsFor(market){
 if(!modelCache.has(market))modelCache.set(market,buildModels(market.days,market.quote.source));
 return modelCache.get(market);
}

const key=r=>[r.origin,r.target,r.baseline].join('|');
function experiments(events, market){
 return [
  {id:'five-hour',name:market.synthetic?'五时点合成回放':'五时点历史回放',description:market.quote.source+'。五个固定时点，14:30 的目标跨到下一交易日。',defaultMatched:true,models:modelsFor(market)},
  {id:'records',name:'本地新增记录',description:'人工录入和历史补录。按实际记录时间和目标时间区分。',defaultMatched:false,
    models:[{id:'manual',name:'人工记录',available:true,rows:readData(events).records}]},
 ];
}
function bounds(rows){const ds=rows.map(r=>r.origin.slice(0,10)).sort();return{from:ds[0]??null,to:ds.at(-1)??null};}
export function experimentCatalog(events, market){return experiments(events, market).map(e=>({id:e.id,name:e.name,description:e.description,defaultMatched:e.defaultMatched,models:e.models.map(m=>({...m,rows:undefined,...bounds(m.rows??[]),count:m.rows?.length??0,evaluated:m.available?summary(m.rows).evaluated:0}))}));}
export function experimentView(events,market,{experiment='five-hour',method,from=market.firstDate,to=market.snapshotDate,matched=true}={}){
 const e=experiments(events, market).find(e=>e.id===experiment);if(!e)throw Error('未知试验');
 const available=e.models.filter(m=>m.available),selected=method?e.models.find(m=>m.id===method):available[0];if(!selected?.available)throw Error('所选方法尚未运行，不能生成成绩');
 const inRange=r=>r.origin.slice(0,10)>=from&&r.origin.slice(0,10)<=to;
 const sets=available.map(m=>new Set(m.rows.filter(r=>inRange(r)&&r.actual!==null).map(key)));
 const common=new Set([...(sets[0]??[])].filter(k=>sets.every(s=>s.has(k))));
 const filter=rows=>rows.filter(r=>inRange(r)&&(!matched||r.actual===null||common.has(key(r))));
 const rows=filter(selected.rows),stats=summary(rows),scope=bounds(rows);
 return{experiment:{id:e.id,name:e.name,type:e.type??'prediction',description:e.description},method:{id:selected.id,name:selected.name,note:selected.note},range:{from,to,matched,commonCompleted:common.size},scope,rows,summary:stats,paper:null,comparison:available.map(m=>({id:m.id,name:m.name,...bounds(filter(m.rows)),...summary(filter(m.rows))})),pending:rows.filter(r=>r.actual===null).length};
}
