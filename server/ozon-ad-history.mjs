import {addCarts,cartCount,enrichFrozenCarts} from './ad-carts.mjs';
import {historyDay, historyCutoff} from './history-policy.mjs';
const BASE='https://api-performance.ozon.ru';
const tokenCache=new Map();
const amount=value=>Number(String(value??'0').replace(/\s/g,'').replace(',','.'));
const dateKey=value=>/^\d{2}\.\d{2}\.\d{4}$/.test(String(value))?String(value).split('.').reverse().join('-'):String(value).slice(0,10);
const tableFor=project=>project==='melori'?'settings':'droprise_settings';
const read=async(pool,table,key)=>(await pool.query(`select value from ${table} where key=$1`,[key])).rows[0]?.value;
const save=async(pool,table,key,value)=>pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,[key,JSON.stringify(value)]);
export function reportRows(report){
 const result={};for(const campaign of Object.values(report))for(const row of campaign?.report?.rows||[]){
  const day=dateKey(row.date),sku=String(row.sku||''),spend=amount(row.moneySpent);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!sku||!Number.isFinite(spend)||spend<0)throw Error('AD_INVALID_ROW');
  const values=result[day]||=( {} );values[sku]=(values[sku]||0)+spend;
 }if(!Object.keys(result).length){const reports=Object.values(report);if(!reports.length||!reports.every(c=>Array.isArray(c?.report?.rows)&&c.report.rows.length===0&&c.report.totals?.moneySpent!=null&&amount(c.report.totals.moneySpent)===0))throw Error('AD_EMPTY_REPORT');}return result;
}
function addFunnel(items,key,metrics){
 const item=items[key]??{views:0,clicks:0,orders:0};
 addCarts(item,metrics.carts,!items[key]);
 for(const field of ['views','clicks','orders'])item[field]+=metrics[field];
 items[key]=item;
}
export function reportFunnel(report,{dailyRows=[],from,to}={}){
 const result={};let rows=0;
 for(const [campaignId,campaign] of Object.entries(report)){
  if(!Array.isArray(campaign?.report?.rows))throw Error('AD_INVALID_FUNNEL');
  // Ozon опускает нулевые счётчики даже в строках с отложенными заказами.
  // Принимаем пропуск за ноль только после сверки всей кампании с её итогом.
  const zeroOmitted=key=>{
   let total=campaign.report.totals?.[key];
   if(total==null&&from&&to){
    const daily=dailyRows.filter(r=>String(r.id)===campaignId&&dateKey(r.date)>=from&&dateKey(r.date)<=to);
    if(daily.length&&daily.every(r=>r[key]!=null&&Number.isSafeInteger(amount(r[key]))&&amount(r[key])>=0))total=daily.reduce((sum,r)=>sum+amount(r[key]),0);
   }
   const known=campaign.report.rows.filter(r=>r[key]!=null).map(r=>amount(r[key]));
   return total!=null&&Number.isSafeInteger(amount(total))&&amount(total)>=0&&known.every(x=>Number.isSafeInteger(x)&&x>=0)&&known.reduce((sum,x)=>sum+x,0)===amount(total);
  };
  const omitted={views:zeroOmitted('views'),clicks:zeroOmitted('clicks')};
  const totalCarts=campaign.report.totals?.toCart;
  const cartTotalMatches=totalCarts!=null && cartCount(totalCarts)!=null &&
   campaign.report.rows.every(r=>!Object.hasOwn(r,'toCart')||cartCount(r.toCart)!=null) && zeroOmitted('toCart');
  for(const row of campaign.report.rows){
   rows++;const day=dateKey(row.date),sku=String(row.sku||'');
   const views=row.views==null?(omitted.views?0:NaN):amount(row.views),clicks=row.clicks==null?(omitted.clicks?0:NaN):amount(row.clicks);
   const orders=row.orders!=null?amount(row.orders):row.ordersMoney!=null&&amount(row.ordersMoney)===0?0:NaN;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!sku||![views,clicks,orders].every(x=>Number.isSafeInteger(x)&&x>=0))throw Error('AD_INVALID_FUNNEL');
   const carts=cartTotalMatches && !Object.hasOwn(row,'toCart') ? 0 :
    totalCarts!=null && !cartTotalMatches ? null : cartCount(row.toCart);
   addFunnel(result[day]||={},sku,{views,clicks,orders,carts});
  }
 }
 if(!rows){const reports=Object.values(report);if(!reports.length||!reports.every(c=>{const t=c.report.totals;return t&&['views','clicks'].every(k=>t[k]!=null&&amount(t[k])===0)&&(t.orders!=null?amount(t.orders)===0:t.ordersMoney!=null&&amount(t.ordersMoney)===0);}))throw Error('AD_EMPTY_REPORT');}return result;
}
const activeRow=r=>['moneySpent','views','clicks','orders','toCart'].some(key=>amount(r[key])>0);
const taskKey=task=>JSON.stringify([task.from,task.to,[...task.campaigns].map(String).sort()]);
async function storeFunnel(pool,project,state,mapping){
 const table=tableFor(project);
 if(!mapping){
  const catalogue=(await pool.query("select payload from app_private.stock_snapshots where project=$1 and marketplace='ozon' order by snapshot_day desc limit 1",[project])).rows[0]?.payload;
  if(!catalogue?.products)throw Error('AD_CATALOGUE_MISSING');mapping={};
  for(const p of catalogue.products)for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku)mapping[String(sku)]=String(p.offer_id).split('_')[0];
 }
 const missing=[...new Set(Object.values(state.funnelBySku||{}).flatMap(x=>Object.keys(x)))].filter(sku=>!mapping[sku]);
 if(missing.length){
  const cfg=await read(pool,table,'ozCfg');for(let i=0;i<missing.length;i+=100){const r=await fetch('https://api-seller.ozon.ru/v3/product/info/list',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({sku:missing.slice(i,i+100)}),signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('AD_MAPPING_HTTP');const info=await r.json();for(const p of info.items||[])for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku)mapping[String(sku)]=String(p.offer_id).split('_')[0];}
 }
 const value=await read(pool,table,'ozAd')||{};value.funnel={...value.funnel};value.funnelMeta={...value.funnelMeta};
 for(const segment of state.segments)for(let day=segment.from;day<=segment.to;day=new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10)){
  const saved=await read(pool,table,'ozAdDay:'+day);
  const frozen=saved?.funnelVersion===1 && day<historyCutoff() && saved.funnel;
  let items={},capturedAt=new Date().toISOString();
  for(const [sku,metrics] of Object.entries(state.funnelBySku?.[day]||{})){
   if(!mapping[sku])throw Error('AD_UNMAPPED_SKU');
   addFunnel(items,mapping[sku],metrics);
  }
  let cartsComplete=state.cartVersion===1 && Object.values(items).every(item=>item.carts!=null);
  if(frozen){
   capturedAt=saved.funnelCapturedAt;
   if(saved.cartsComplete!==undefined || !state.cartVersion){
    items=saved.funnel;
    cartsComplete=saved.cartsComplete;
   }else{
    const updated=enrichFrozenCarts(saved.funnel,items);
    cartsComplete=updated.cartsComplete;
    items=updated.items;
   }
  }
  value.funnel[day]=items;
  const cartMeta=state.cartVersion===1 || saved?.cartsComplete!==undefined ? {cartsComplete} : {};
  value.funnelMeta[day]={complete:true,capturedAt,scope:'SKU',...cartMeta};
  if(!frozen || (saved.cartsComplete===undefined && state.cartVersion===1)){
   await save(pool,table,'ozAdDay:'+day,{...saved,funnel:items,funnelVersion:1,funnelCapturedAt:capturedAt,...cartMeta});
  }
 }
 value.funnelUpdatedAt=new Date().toISOString();await save(pool,table,'ozAd',value);
}
export async function restoreAdvertising(pool,project){
 const table=tableFor(project);
 const rows=(await pool.query("select new_value->'value' as value from app_private.audit where table_name=$1 and row_key='ozAd' order by id desc limit 100",[table])).rows;
 const days={};for(const {value} of rows){
  if(!value?.dailyProducts||value.errors?.some(e=>!String(e).includes('кампаний другого типа')))continue;
  for(const [day,items] of Object.entries(value.dailyProducts))if(!days[day])days[day]={items,bySku:value.bySku?.[day]||{},ad:value.ad?.[day],capturedAt:value.updatedAt,complete:true,scope:'SKU'};
 }
 const previous=await read(pool,table,'ozAd')||{};
 const merged={...previous,dailyProducts:{...previous.dailyProducts},bySku:{...previous.bySku},ad:{...previous.ad},dayMeta:{...previous.dayMeta}};
 for(const [day,data] of Object.entries(days)){
  if(!await read(pool,table,'ozAdDay:'+day))await save(pool,table,'ozAdDay:'+day,data);
  if(!Object.keys(merged.dailyProducts[day]||{}).length){merged.dailyProducts[day]=data.items;merged.bySku[day]=data.bySku;}
  merged.dayMeta[day]={capturedAt:data.capturedAt,complete:true,scope:'SKU'};
 }
 if(Object.keys(days).length){merged.detailsRestoredAt=new Date().toISOString();merged.detailsUpdatedAt=Object.values(days).map(d=>d.capturedAt).sort().at(-1);const good=rows.find(x=>Object.keys(x.value?.dailyProducts||{}).length&&!x.value.errors?.some(e=>!String(e).includes('кампаний другого типа')))?.value;merged.errors=good?.errors||[];merged.partial=!!merged.errors.length;await save(pool,table,'ozAd',merged);}
 return Object.keys(days).length;
}
async function auth(project,cfg){
 const cached=tokenCache.get(project);if(cached&&cached.until>Date.now())return cached.token;
 const r=await fetch(BASE+'/api/client/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_id:cfg.perfId,client_secret:cfg.perfSecret,grant_type:'client_credentials'}),signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('AD_TOKEN_'+r.status);const data=await r.json();if(!data.access_token)throw Error('AD_TOKEN');
 tokenCache.set(project,{token:data.access_token,until:Date.now()+Math.max(60,Number(data.expires_in||1800)-60)*1000});return data.access_token;
}
export async function advertisingTick(pool,project){
 const tickStarted=Date.now(),table=tableFor(project),today=historyDay(),cfg=await read(pool,table,'ozCfg');if(!cfg?.perfId||!cfg?.perfSecret)return;
 let state=await read(pool,table,'ozAdSync');
 if(!state){const restored=await restoreAdvertising(pool,project);state={phase:'daily',restored,nextAt:0};}
 if(Date.now()<(state.nextAt||0))return;
 if(!state.funnelVersion&&state.segments&&state.dailyRows&&!state.uuid&&state.reportIndex===0&&['dailyRead','campaigns','create'].includes(state.phase)){
  const previous=(await pool.query("select new_value->'value' as value from app_private.audit where table_name=$1 and row_key='ozAdSync' and new_value->'value'->>'phase'='done' and new_value->'value'->>'funnelVersion' is null order by id desc limit 1",[table])).rows[0]?.value;
  if(previous?.tasks?.length)state={...previous,phase:'funnelCampaigns',nextAt:state.nextAt};
 }
 if(state.phase==='done'&&!state.funnelVersion)state.phase='funnelCampaigns';
 if(state.phase==='done'&&state.cartVersion===1&&state.today===today&&Date.now()-state.completedAt<6*3600000)return;
 if(state.phase==='done')state={phase:'daily',nextAt:0,restored:state.restored};
 const request=async(path,body)=>{
  const token=await auth(project,cfg);const r=await fetch(BASE+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
  if(!r.ok){const e=new Error('AD_HTTP_'+r.status);e.retryAfter=Math.max(60000,Number(r.headers.get('retry-after')||60)*1000);throw e;}return r.json();
 };
 const consume=async()=>{
  const task=state.tasks[state.reportIndex],report=await request('/api/client/statistics/report?'+new URLSearchParams({UUID:state.uuid}));
  if(!task.campaigns.every(id=>Array.isArray(report[String(id)]?.report?.rows)))throw Error('AD_MISSING_CAMPAIGN');
  const spend=state.mode!=='funnelOnly'?reportRows(report):null,funnel=state.funnelVersion===1?reportFunnel(report,{dailyRows:state.dailyRows,...task}):null;
  if(spend)for(const [day,items] of Object.entries(spend)){const target=state.bySku[day]||={};for(const [sku,value] of Object.entries(items))target[sku]=(target[sku]||0)+value;}
  if(funnel)for(const [day,items] of Object.entries(funnel)){const target=(state.funnelBySku[day]||={});for(const [sku,metrics]of Object.entries(items)){addFunnel(target,sku,metrics);}}
  state.reportIndex++;delete state.uuid;state.phase=state.reportIndex<state.tasks.length?'create':state.mode==='funnelOnly'?'funnelCommit':'commit';
 };
 try{
  if(state.phase==='funnelCampaigns'){
   const data=await request('/api/client/campaign');if(!Array.isArray(data.list))throw Error('AD_CAMPAIGNS_RESPONSE');
   const types=new Map(data.list.map(c=>[String(c.id),c.advObjectType]));
   const history=(await pool.query("select jsonb_build_object('uuid',new_value->'value'->'uuid','task',(new_value->'value'->'tasks')->((new_value->'value'->>'reportIndex')::int)) as meta from app_private.audit where table_name=$1 and row_key='ozAdSync' and new_value->'value'->>'phase'='download' order by id desc limit 100",[table])).rows;
   const ready=new Map();for(const {meta}of history)if(meta?.uuid&&meta.task&&!ready.has(taskKey(meta.task)))ready.set(taskKey(meta.task),meta.uuid);
   const tasks=[];for(const segment of state.segments){
    const needed=new Set(state.dailyRows.filter(r=>{const day=dateKey(r.date);return day>=segment.from&&day<=segment.to&&activeRow(r)&&types.get(String(r.id))==='SKU';}).map(r=>String(r.id)));
    for(const old of state.tasks.filter(t=>t.from===segment.from&&t.to===segment.to)){if(old.campaigns.some(id=>needed.has(String(id)))){tasks.push({...old,readyUuid:ready.get(taskKey(old))});for(const id of old.campaigns)needed.delete(String(id));}}
    const ids=[...needed];for(let i=0;i<ids.length;i+=10)tasks.push({...segment,campaigns:ids.slice(i,i+10)});
   }
   state={...state,tasks,reportIndex:0,funnelBySku:{},funnelVersion:1,cartVersion:1,mode:'funnelOnly',phase:tasks.length?'create':'funnelCommit'};
  }else if(state.phase==='funnelCommit'){
   await storeFunnel(pool,project,state);state.phase='daily';state.backfillOnly=true;
  }else if(state.phase==='daily'){
   const cached=(await pool.query(`select key,value from ${table} where key like 'ozAdDay:%'`)).rows;
   const frozen=new Set(cached.filter(x=>x.value?.funnelVersion===1&&x.value.cartsComplete!==undefined&&(state.backfillOnly||x.key.slice(8)<historyCutoff(today))).map(x=>x.key.slice(8)));
   const needed=[];for(let i=30;i>=0;i--){const day=new Date(Date.parse(today+'T12:00:00Z')-i*86400000).toISOString().slice(0,10);if(!frozen.has(day))needed.push(day);}
   const segments=[];for(const day of needed){const last=segments.at(-1),prior=last&&new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10);if(last&&last.to===prior)last.to=day;else segments.push({from:day,to:day});}
   state={...state,today,segments,index:0,dailyRows:[],tasks:[],reportIndex:0,bySku:{},funnelBySku:{},funnelVersion:1,cartVersion:1,mode:'normal',phase:segments.length?'dailyRead':'done'};if(!segments.length)state.completedAt=Date.now();
  }else if(state.phase==='dailyRead'){
   const segment=state.segments[state.index];const data=await request('/api/client/statistics/daily/json?'+new URLSearchParams({dateFrom:segment.from,dateTo:segment.to}));
   if(!Array.isArray(data.rows))throw Error('AD_DAILY_RESPONSE');state.dailyRows.push(...data.rows);state.index++;if(state.index>=state.segments.length)state.phase='campaigns';
  }else if(state.phase==='campaigns'){
   const data=await request('/api/client/campaign');if(!Array.isArray(data.list))throw Error('AD_CAMPAIGNS_RESPONSE');
   const types=new Map(data.list.map(c=>[String(c.id),c.advObjectType]));const active=[...new Set(state.dailyRows.filter(activeRow).map(r=>String(r.id)))];
   state.unsupported=active.filter(id=>types.get(id)!=='SKU');
   for(const segment of state.segments){const ids=[...new Set(state.dailyRows.filter(r=>{const day=dateKey(r.date);return day>=segment.from&&day<=segment.to&&activeRow(r)&&types.get(String(r.id))==='SKU';}).map(r=>String(r.id)))];for(let i=0;i<ids.length;i+=10)state.tasks.push({...segment,campaigns:ids.slice(i,i+10)});}
   state.phase=state.tasks.length?'create':'commit';
  }else if(state.phase==='create'){
   const task=state.tasks[state.reportIndex];if(task.readyUuid){state.uuid=task.readyUuid;await consume();}else{const data=await request('/api/client/statistics/json',{campaigns:task.campaigns,dateFrom:task.from,dateTo:task.to,groupBy:'DATE'});
   if(!data.UUID)throw Error('AD_REPORT_UUID');state.uuid=data.UUID;state.phase='poll';state.waitStarted=Date.now();}
  }else if(state.phase==='poll'){
   const data=await request('/api/client/statistics/'+state.uuid);
   if(data.state==='ERROR'){delete state.uuid;state.phase='create';throw Error('AD_REPORT_FAILED');}
   if(data.state==='OK')state.phase='download';
  }else if(state.phase==='download'){
   await consume();
  }else if(state.phase==='commit'){
   const catalogue=(await pool.query("select payload from app_private.stock_snapshots where project=$1 and marketplace='ozon' order by snapshot_day desc limit 1",[project])).rows[0]?.payload;
   if(!catalogue?.products)throw Error('AD_CATALOGUE_MISSING');const mapping={};for(const p of catalogue.products)for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku)mapping[String(sku)]=String(p.offer_id).split('_')[0];
   const missing=[...new Set(Object.values(state.bySku).flatMap(x=>Object.keys(x)))].filter(sku=>!mapping[sku]);
   if(missing.length){const r=await fetch('https://api-seller.ozon.ru/v3/product/info/list',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({sku:missing.slice(0,100)}),signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('AD_MAPPING_HTTP');const info=await r.json();for(const p of info.items||[])for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku)mapping[String(sku)]=String(p.offer_id).split('_')[0];}
   const result=await read(pool,table,'ozAd')||{};result.dailyProducts={...result.dailyProducts};result.ad={...result.ad};result.bySku={...result.bySku};result.dayMeta={...result.dayMeta};
   for(const segment of state.segments)for(let day=segment.from;day<=segment.to;day=new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10)){
    const saved=await read(pool,table,'ozAdDay:'+day);if(saved?.complete&&day<historyCutoff(today)){result.dailyProducts[day]=saved.items;result.bySku[day]=saved.bySku;result.ad[day]=saved.ad;result.dayMeta[day]={capturedAt:saved.capturedAt,complete:true,scope:'SKU'};continue;}
    const items={},values=state.bySku[day]||{};for(const [sku,value] of Object.entries(values)){if(!mapping[sku])throw Error('AD_UNMAPPED_SKU');items[mapping[sku]]=(items[mapping[sku]]||0)+value;}
    const total=state.dailyRows.filter(r=>dateKey(r.date)===day).reduce((sum,r)=>sum+amount(r.moneySpent),0);const snapshot={items,bySku:values,ad:total,complete:true,scope:'SKU',capturedAt:new Date().toISOString()};
    await save(pool,table,'ozAdDay:'+day,snapshot);result.dailyProducts[day]=items;result.bySku[day]=values;result.ad[day]=total;result.dayMeta[day]={capturedAt:snapshot.capturedAt,complete:true,scope:'SKU'};
   }
   result.errors=state.unsupported.length?[`${state.unsupported.length} кампаний другого типа не распределены по товарам`]:[];result.partial=!!result.errors.length;result.updatedAt=new Date().toISOString();result.detailsUpdatedAt=result.updatedAt;await save(pool,table,'ozAd',result);
   if(state.funnelVersion===1)await storeFunnel(pool,project,state,mapping);
   state.phase='done';state.completedAt=Date.now();
  }
  if(state.phase==='funnelCommit'){await storeFunnel(pool,project,state);state.phase='daily';state.backfillOnly=true;}
  state.error=null;state.nextAt=Math.max(tickStarted+60000,Date.now());
 }catch(error){if(error.message==='AD_HTTP_404'&&state.tasks?.[state.reportIndex]?.readyUuid){delete state.tasks[state.reportIndex].readyUuid;delete state.uuid;state.phase='create';}state.error=error.message.startsWith('AD_')?error.message:'AD_SYNC_FAILED';state.nextAt=Date.now()+Math.max(error.retryAfter||300000,60000);}
 await save(pool,table,'ozAdSync',state);
}
export function startAdvertisingHistory(pool){
 // Не запускать фоновые запросы каталога во время закрытия остатков.
 let running=false;const tick=async()=>{if(running||new Date().getUTCHours()===20)return;running=true;let client;try{client=await pool.connect();if(!(await client.query('select pg_try_advisory_lock(74380921) as locked')).rows[0].locked)return;try{for(const project of ['droprise','melori'])await advertisingTick(pool,project);}finally{await client.query('select pg_advisory_unlock(74380921)');}}catch{console.error('advertising_history_failed');}finally{client?.release();running=false;}};
 void tick();const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);
}
