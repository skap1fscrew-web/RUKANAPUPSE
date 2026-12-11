import {readFile} from 'node:fs/promises';
import {moscowDay} from './stock-history.mjs';
import {isFrozenDay,historyCutoff} from './history-policy.mjs';
import {fetchOzonAccrualDay} from './logistics-history.mjs';

// Для первого дня 14-дневного РНП нужны 28 предшествующих дней.
const MELORI_HISTORY_DAYS = 28 + 13;
export const shiftDay=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
export function redemptionForecast(finance,returns,skuMap,from,to,window=7,today=moscowDay()){
 const sales={},refusals={},unknown={},seenSales=new Set(),seenReturns=new Set();
 const add=(bag,day,code,n)=>{(bag[day]??={})[code]=((bag[day]||{})[code]||0)+n;};
 for(const row of finance)for(const r of row.payload.accruals||[])for(const product of r.posting?.products||[]){
  if(!(Number(product.commission?.sale_amount?.amount)>0))continue;
  const code=skuMap[String(product.sku)],n=Number(product.quantity),identity=`${r.unit_number}:${product.sku}`;
  if(!code||!(n>0)||seenSales.has(identity))continue;
  seenSales.add(identity);add(sales,String(row.accrual_day).slice(0,10),code,n);
 }
 for(const r of returns.returns||[]){
  if(seenReturns.has(String(r.id)))throw new Error('REDEMPTION_DUPLICATE_RETURN');seenReturns.add(String(r.id));
  if(r.logistic?.technical_return_moment)continue;
  const timestamp=r.logistic?.return_date;
  if(!timestamp||!Number.isFinite(Date.parse(timestamp)))continue;
  const day=moscowDay(new Date(timestamp)),code=String(r.product?.offer_id||'').split('_')[0],n=Number(r.product?.quantity);
  if(code&&n>0)add(['Cancellation','FullReturn','ClientReturn','PartialReturn'].includes(r.type)?refusals:unknown,day,code,n);
 }
 const coverage=new Set(finance.map(x=>String(x.accrual_day).slice(0,10))),days={};
 for(let day=from;day<=to&&day<=today;day=shiftDay(day,1)){
  const start=shiftDay(day,-window),end=shiftDay(day,-1);
  if(!returns.from||start<returns.from||end>returns.to)continue;
  const totals={};let complete=true;
  for(let d=start;d<=end;d=shiftDay(d,1)){
   if(!coverage.has(d)){complete=false;break;}
   for(const [code,n] of Object.entries(sales[d]||{}))(totals[code]??={sales:0,returns:0}).sales+=n;
   for(const [code,n] of Object.entries(refusals[d]||{}))(totals[code]??={sales:0,returns:0}).returns+=n;
   for(const [code,n] of Object.entries(unknown[d]||{})){const item=totals[code]??={sales:0,returns:0};item.unknown=(item.unknown||0)+n;}
  }
  if(!complete)continue;
  days[day]={from:start,to:end,items:Object.fromEntries(Object.entries(totals).map(([code,x])=>[code,{...x,percent:x.unknown?null:Math.round(x.sales/(x.sales+x.returns)*10000)/100}]))};
 }
 return days;
}
export async function syncReturns(pool,project,{from='2026-10-04',to=moscowDay(),fetcher=fetch}={}){
 const table=project==='droprise'?'droprise_settings':project==='melori'?'settings':null;if(!table)throw new Error('PROJECT');
 const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;if(!cfg?.clientId||!cfg?.apiKey)throw new Error('RETURN_CREDENTIALS');
 const previous=(await pool.query('select payload from app_private.ozon_returns_history where project=$1',[project])).rows[0]?.payload;
 const requestFrom=previous?.to&&previous?.from<=from?[shiftDay(previous.to,1),historyCutoff()].sort()[0]:from;
 const returns=[],seen=new Set();let last=0;
 for(let page=0;page<10000;page++){
  const r=await fetcher('https://api-seller.ozon.ru/v1/returns/list',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({filter:{logistic_return_date:{time_from:shiftDay(requestFrom,-1)+'T21:00:00Z',time_to:to+'T20:59:59Z'}},limit:500,last_id:last}),signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw new Error('RETURNS_HTTP_'+r.status);
  const data=await r.json();if(!Array.isArray(data.returns))throw new Error('RETURNS_RESPONSE');
  for(const item of data.returns){if(seen.has(String(item.id)))throw new Error('RETURNS_DUPLICATE');seen.add(String(item.id));returns.push(item);}
  if(!data.has_next){
   const combined=new Map((previous?.returns||[]).map(r=>[String(r.id),r]));for(const row of returns){const old=combined.get(String(row.id)),timestamp=old?.logistic?.return_date;const day=timestamp&&Number.isFinite(Date.parse(timestamp))?moscowDay(new Date(timestamp)):null;if(!old||!day||!isFrozenDay(day))combined.set(String(row.id),row);}
   const payload={from:previous?.from&&previous.from<from?previous.from:from,to,returns:[...combined.values()]};await pool.query('insert into app_private.ozon_returns_history(project,payload) values($1,$2) on conflict(project) do update set payload=excluded.payload,updated_at=now()',[project,JSON.stringify(payload)]);return {count:payload.returns.length,types:[...new Set(payload.returns.map(x=>x.type))]};
  }
  const next=Number(data.returns.at(-1)?.id);if(!next||next<=last)throw new Error('RETURNS_CURSOR');last=next;
 }
 throw new Error('RETURNS_PAGE_LIMIT');
}
export async function syncRedemptionFinance(pool,project,from,to,{fetcher=fetch}={}){
 const table=project==='droprise'?'droprise_settings':project==='melori'?'settings':null;if(!table)throw new Error('PROJECT');
 const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;if(!cfg?.clientId||!cfg?.apiKey)throw new Error('REDEMPTION_CREDENTIALS');
 const logisticsDays = project === 'melori' ? new Set((await pool.query(`
  select accrual_day::text as day from app_private.ozon_logistics_days
  where project=$1 and accrual_day between $2 and $3 and accrual_day<$4
    and payload->>'accountId'=$5 and payload->>'source'='/v1/finance/accrual/by-day'
    and jsonb_typeof(payload->'accruals')='array'
 `,[project,from,to,historyCutoff(),String(cfg.clientId)])).rows.map(row=>row.day)) : null;
 for(let day=from;day<=to;day=shiftDay(day,1)){
  if(logisticsDays?.has(day))continue;
  if(isFrozenDay(day)&&(await pool.query('select 1 from app_private.ozon_redemption_finance_days where project=$1 and accrual_day=$2',[project,day])).rowCount)continue;
  const accruals=await fetchOzonAccrualDay(cfg,day,fetcher);
  await pool.query('insert into app_private.ozon_redemption_finance_days(project,accrual_day,payload) values($1,$2,$3) on conflict(project,accrual_day) do update set payload=excluded.payload,updated_at=now()',[project,day,JSON.stringify({accruals})]);
 }
}
export async function startRedemptionHistory(pool,{enabled=true,logger=console,fetcher=fetch}={}){
 if(!enabled)return ()=>{};
 await pool.query(await readFile(new URL('./sql/007-redemption-history.sql',import.meta.url),'utf8'));
 let running=false;
 const tick=async()=>{
  if(running)return;running=true;
  try{
   const today=moscowDay();
   await Promise.all(['droprise','melori'].map(async project=>{
    try {
     const recent=(await pool.query("select 1 from app_private.ozon_returns_history where project=$1 and updated_at>now()-interval '2 hours'",[project])).rowCount;
     if(recent)return;
     const financeFrom=shiftDay(today,project==='melori'?-MELORI_HISTORY_DAYS:-7);
     await syncRedemptionFinance(pool,project,financeFrom,today,{fetcher});
     const returns=await syncReturns(pool,project,{fetcher,to:today,...(project==='melori'?{from:financeFrom}:{})});
     logger.info('returns_history_saved',{project,...returns});
    }catch{logger.error('returns_history_failed',{project});}
   }));
  }finally{running=false;}
 };
 void tick();const timer=setInterval(()=>void tick(),2*3600000);timer.unref();return ()=>clearInterval(timer);
}
