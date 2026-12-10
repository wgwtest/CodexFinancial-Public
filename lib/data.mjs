import fs from 'node:fs';
export const jsonl=p=>fs.existsSync(p)?fs.readFileSync(p,'utf8').split(/\r?\n/).filter(s=>s.trim()).map(JSON.parse):[];
export const number=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
export const sign=(p,b)=>Math.sign(Math.round(p*100)-Math.round(b*100));
export function dateTime(v){
 if(typeof v!=='string'||!v)return '';
 const s=v.replace(' ','T');const d=new Date(/Z$|[+-]\d{2}:\d{2}$/.test(s)?s:s+'+08:00');
 if(!Number.isFinite(+d))return '';
 return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(d);
}
export function scores(row){
 const actual=number(row.actual),base=number(row.baseline),point=number(row.point),low=number(row.low),high=number(row.high);
 return {directionHit:actual===null||base===null||row.direction===null?null:sign(actual,base)===row.direction,
  error:actual===null||point===null?null:Math.abs(point-actual),
  baselineError:actual===null||base===null?null:Math.abs(base-actual),
  intervalHit:actual===null||low===null||high===null?null:low<=actual&&actual<=high};
}
export function summary(rows){
 const evaluated=rows.filter(r=>typeof r.directionHit==='boolean'),points=rows.filter(r=>number(r.error)!==null),intervals=rows.filter(r=>typeof r.intervalHit==='boolean'),avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
 const returnRows=points.filter(r=>number(r.baseline)!==null&&r.baseline>0),majority=rows.filter(r=>r.actual!==null&&[-1,0,1].includes(r.original?.majority_2025??r.original?.majority_direction_2025));
 return {count:rows.length,evaluated:evaluated.length,hits:evaluated.filter(r=>r.directionHit).length,accuracy:avg(evaluated.map(r=>+r.directionHit)),mae:avg(points.map(r=>r.error)),baselineMAE:avg(points.filter(r=>r.baselineError!==null).map(r=>r.baselineError)),maeReturnPP:avg(returnRows.map(r=>r.error/r.baseline*100)),baselineReturnMAE:avg(returnRows.map(r=>r.baselineError/r.baseline*100)),majorityAccuracy:avg(majority.map(r=>+(sign(r.actual,r.baseline)===(r.original.majority_2025??r.original.majority_direction_2025)))),coverage:avg(intervals.map(r=>+r.intervalHit)),intervalCount:intervals.length,pointCount:points.length,days:new Set(rows.map(r=>r.origin.slice(0,10))).size};
}
export function readData(events=[]){
 const records=events.filter(e=>e.type==='forecast').map(e=>{
  const actual=events.find(a=>a.type==='evaluation'&&a.forecastId===e.id)?.actual??null;
  const row={...e,actual,methodName:'人工研究记录',cohort:'records',source:e.retrospective?'界面补录 · 非事前预测':'界面记录',quality:'人工录入 · 未验证',intervalType:'人工研究区间',issued:dateTime(e.recordedAt)};return{...row,...scores(row)};
 });
 return {records};
}
