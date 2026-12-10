import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {jsonl,dateTime,readData,summary,number} from './lib/data.mjs';
import {schedule} from './lib/models.mjs';
import {marketCatalog} from './lib/market.mjs';
import {marketDirectory,backtestDirectory,personalDirectory,openPersonalStore,openBacktestDirectory} from './lib/storage.mjs';
import {demoStrategy} from './lib/demo-strategy.mjs';
import {backtestStore} from './lib/backtest-results.mjs';
import {methods,forecastContract} from './lib/methods.mjs';
import {experimentCatalog,experimentView} from './lib/experiments.mjs';
const ROOT=path.dirname(fileURLToPath(import.meta.url));
export function createServer({dataDir=personalDirectory,marketDir=marketDirectory,backtestDir=backtestDirectory}={}){
 const legacy=dataDir===personalDirectory?path.join(ROOT,'data','records.jsonl'):undefined;
 const store=openPersonalStore(dataDir,marketDir,legacy);
 const markets=marketCatalog(marketDir),backtests=backtestStore(openBacktestDirectory(backtestDir,marketDir,dataDir));
 const append=e=>fs.appendFileSync(store,JSON.stringify(e)+'\n',{mode:0o600});
 const reply=(res,status,data,extra={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra});res.end(JSON.stringify(data));};
 return http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'");
  try{
   const u=new URL(req.url,'http://127.0.0.1');
   let market,events;
   if(u.pathname.startsWith('/api/')){
    if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host??''))return reply(res,403,{error:'交易策略接口仅供本机界面访问'});
    const symbol=u.searchParams.get('symbol')??'DEMO';
    market=markets.get(symbol);
    if(!market)return reply(res,404,{error:'此证券尚无本机行情缓存。请先运行 npm run market:sync。'});
    events=()=>{
     const all=jsonl(store);
     const ids=new Set(all.filter(e=>e.type==='forecast'&&(e.symbol??'DEMO')===symbol).map(e=>e.id));
     return all.filter(e=>e.type==='forecast'?ids.has(e.id):e.type==='evaluation'&&ids.has(e.forecastId));
    };
   }
   if(req.method==='GET'&&u.pathname==='/api/bootstrap'){
    const {symbol,name,firstDate,snapshotDate,quote,synthetic}=market;
    const demos=synthetic?demoStrategy.books.map(book=>({id:book.id,strategy:demoStrategy.strategy,
      version:demoStrategy.version,profile:book.id,from:demoStrategy.from,to:demoStrategy.to,source:demoStrategy.source})):[];
    const strategyRuns=[...demos,...backtests.list(symbol)];
    return reply(res,200,{symbol,name,firstDate,snapshotDate,quote,synthetic,strategyReplay:strategyRuns.length>0,
      strategyRuns,instruments:markets.list(),timezone:'Asia/Shanghai',methods,contract:forecastContract,schedule});
   }
   if(req.method==='GET'&&u.pathname==='/api/forecasts'){
    const dataset=u.searchParams.get('dataset')??'replay';if(!['replay','records'].includes(dataset))return reply(res,400,{error:'未知数据集'});
    let rows=dataset==='records'?readData(events()).records:experimentView([],market).rows;const date=u.searchParams.get('date'),method=u.searchParams.get('method');
    if(date)rows=rows.filter(r=>r.origin.startsWith(date));if(method)rows=rows.filter(r=>r.method===method);
    return reply(res,200,{rows,summary:summary(rows)});
   }
   if(req.method==='GET'&&u.pathname==='/api/experiments')return reply(res,200,{experiments:experimentCatalog(events(),market)});
   if(req.method==='GET'&&u.pathname==='/api/experiment'){
    const from=u.searchParams.get('from')??market.firstDate,to=u.searchParams.get('to')??market.snapshotDate;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return reply(res,400,{error:'请选择有效起止日期'});
    try{return reply(res,200,experimentView(events(),market,{experiment:u.searchParams.get('experiment')??'five-hour',method:u.searchParams.get('method')??undefined,from,to,matched:u.searchParams.get('matched')!=='0'}));}catch(e){return reply(res,400,{error:e.message});}
   }
   if(req.method==='GET'&&u.pathname==='/api/strategy-trades'){
    const run=u.searchParams.get('run');
    if(market.synthetic&&(!run||demoStrategy.books.some(book=>book.id===run)))return reply(res,200,demoStrategy);
    const stored=run&&backtests.get(run,market.symbol);
    if(!stored)return reply(res,404,{error:'该证券未加载此策略回放。'});
    const comparisons=stored.meta.comparisonKey?backtests.list(market.symbol).filter(other=>
      other.id!==run&&other.comparisonKey===stored.meta.comparisonKey):[];
    return reply(res,200,{...stored.meta,books:[stored.book],comparisons});
   }
   if(req.method==='GET'&&u.pathname==='/api/candles'){
    const frame=u.searchParams.get('timeframe')??'1h',until=u.searchParams.get('until')??market.snapshotDate,from=u.searchParams.get('from');
    const validDate=/^\d{4}-\d{2}-\d{2}$/;
    if(!['1d','1h','30m'].includes(frame)||!validDate.test(until)||(from&&(!validDate.test(from)||from>until)))return reply(res,400,{error:'无效K线周期或日期'});
    const run=u.searchParams.get('run');
    if(run&&!(market.synthetic&&demoStrategy.books.some(book=>book.id===run))){
     const snapshot=backtests.candles(run,market.symbol,frame);
     return snapshot?reply(res,200,snapshot):reply(res,404,{error:'该策略的行情快照不可用。'});
    }
    return reply(res,200,market.candles(frame,from,until));
   }
   if(req.method==='POST'&&['/api/records','/api/evaluations'].includes(u.pathname)){
    if(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`)return reply(res,403,{error:'仅接受本地界面的同源请求'});
    if(!req.headers['content-type']?.startsWith('application/json'))return reply(res,415,{error:'需要JSON请求'});
    let bytes=0,parts=[];for await(const part of req){bytes+=part.length;if(bytes>32768)return reply(res,413,{error:'记录过长'});parts.push(part);}let body;try{body=JSON.parse(Buffer.concat(parts));}catch{return reply(res,400,{error:'JSON格式无效'});}
    if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'需要JSON对象'});
    if(u.pathname==='/api/evaluations'){
     const es=events(),forecast=es.find(e=>e.type==='forecast'&&e.id===body.forecastId);
     if(!forecast)return reply(res,404,{error:'仅可评价界面新增记录'});
     if(es.some(e=>e.type==='evaluation'&&e.forecastId===body.forecastId))return reply(res,409,{error:'该记录已评分，不能覆盖原评价'});
     if(dateTime(new Date().toISOString())<forecast.target)return reply(res,409,{error:'尚未到目标时刻'});
     if(number(body.actual)===null||body.actual<=0||typeof body.source!=='string'||!body.source.trim())return reply(res,400,{error:'需要有效实际价格及来源'});
     const e={type:'evaluation',forecastId:body.forecastId,actual:body.actual,source:body.source.slice(0,500),recordedAt:new Date().toISOString()};append(e);return reply(res,201,e);
    }
    if(body.method!=='manual')return reply(res,409,{error:'该方法尚未接入推理；不能将手工输入记成模型运行结果'});
    const origin=dateTime(body.origin),target=dateTime(body.target),now=dateTime(new Date().toISOString());
    if(!origin||!target||target<=origin||origin>now)return reply(res,400,{error:'输入截点须已发生，目标须晚于截点'});
    if(number(body.baseline)===null||body.baseline<=0||![-1,0,1].includes(body.direction))return reply(res,400,{error:'请填写有效基准价和方向'});
    const point=number(body.point),low=number(body.low),high=number(body.high);
    if((point!==null&&point<=0)||(low===null)!==(high===null)||(low!==null&&(low<=0||high<low)))return reply(res,400,{error:'终点价和区间格式不正确'});
    if(typeof body.basis!=='string'||!body.basis.trim()||body.basis.length>4000||typeof body.source!=='string'||!body.source.trim())return reply(res,400,{error:'请填写判断依据和输入数据来源'});
    const e={type:'forecast',id:crypto.randomUUID(),method:'manual',symbol:market.symbol,origin,target,baseline:body.baseline,direction:body.direction,point,low,high,basis:[body.basis.trim()],inputSource:body.source.slice(0,500),recordedAt:new Date().toISOString(),retrospective:target<=now,actual:null};append(e);return reply(res,201,e);
   }
   if(req.method==='POST'&&u.pathname==='/api/predict')return reply(res,409,{error:'原型尚未接入在线模型推理，未生成预测'});
   if(req.method==='GET'&&u.pathname==='/api/export'){
    const es=events();return reply(res,200,{exportedAt:new Date().toISOString(),contract:forecastContract,events:es},{'Content-Disposition':'attachment; filename="tradelab-trading-records.json"'});
   }
   if(req.method==='GET'&&u.pathname==='/vendor/charts.mjs'){
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=3600'});
    return res.end(fs.readFileSync(path.join(ROOT,'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs')));
   }
   const assets={'/':'index.html','/app.js':'app.js','/styles.css':'styles.css','/chart-first.css':'chart-first.css','/favicon.svg':'favicon.svg','/market-chart.js':'market-chart.js','/market-comparison.js':'market-comparison.js','/trade-overlay.js':'trade-overlay.js','/desk-layout.js':'desk-layout.js'};
   if(req.method==='GET'&&Object.hasOwn(assets,u.pathname)){
    const file=assets[u.pathname],types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml'};res.writeHead(200,{'Content-Type':types[file.split('.').at(-1)],'Cache-Control':'no-cache'});return res.end(fs.readFileSync(path.join(ROOT,'public',file)));
   }
   reply(res,404,{error:'未找到资源'});
  }catch(e){console.error(e);reply(res,500,{error:'读取研究数据失败，请查看本地服务日志'});}
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT??8787),server=createServer();server.listen(port,'127.0.0.1',()=>console.log(`TradeLab 短期交易策略工具 http://127.0.0.1:${port} · 仅本机 · Ctrl+C停止`));
}
