import {readFile} from 'node:fs/promises';
import {moscowDay} from './stock-history.mjs';
import {isFrozenDay} from './history-policy.mjs';
// Справочник /v1/finance/accrual/types. Хранение, комиссия, эквайринг, маркетинг исключены.
export const LOGISTICS_TYPES=new Set([16,17,29,32,45,59,98]);
export function moneyCents(value){
 if(value?.currency!=='RUB')throw new Error('LOGISTICS_CURRENCY');
 const text=String(value.amount),match=/^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
 if(!match||/[1-9]/.test((match[3]||'').slice(2)))throw new Error('LOGISTICS_AMOUNT');
 const n=Number(match[2])*100+Number(((match[3]||'')+'00').slice(0,2));
 if(!Number.isSafeInteger(n))throw new Error('LOGISTICS_AMOUNT');
 return match[1]?-n:n;
}
// История уже содержит число продаж и расходы, включая дни без продаж.
export function logisticsPerSale(item) {
 const soldUnits = item?.soldUnits;
 const returnedUnits = item?.returnedUnits;
 const expenseCents = item?.expenseCents;
 if (!Number.isSafeInteger(soldUnits) || soldUnits < 0 || !Number.isSafeInteger(returnedUnits) || returnedUnits < 0 || !Number.isSafeInteger(expenseCents)) return null;
 const netSoldUnits = soldUnits - returnedUnits;
 return {soldUnits, returnedUnits, netSoldUnits, expenseCents, average:netSoldUnits > 0 ? Math.round(expenseCents / netSoldUnits) / 100 : null};
}
export function summarizeLogistics(rows,skuMap){
 const buckets={},seen=new Set(),unmapped=new Set(),unknown=new Set();
 const bucketFor=code=>buckets[code]??={expenseCents:0,units:0,soldUnits:0,returnedUnits:0,services:{},postings:{}};
 const add=(row,product,services,schema)=>{
  const selected=services.filter(s=>LOGISTICS_TYPES.has(s.type_id));if(!selected.length)return;
  const code=skuMap[String(product.sku)];if(!code){unmapped.add(String(product.sku));return;}
  const quantity=Number(product.quantity);
  if(!Number.isSafeInteger(quantity)||quantity<=0)throw new Error('LOGISTICS_QUANTITY');
  if(!row.unit_number)throw new Error('LOGISTICS_POSTING');
  const bucket=bucketFor(code);
  const identity=`${row.unit_number}:${product.sku}`;
  const event=bucket.postings[identity]??={posting:row.unit_number,sku:product.sku,quantity,schema,expenseCents:0};
  event.quantity=Math.max(event.quantity,quantity);
  for(const service of selected){const amount=-moneyCents(service.accrued);bucket.expenseCents+=amount;event.expenseCents+=amount;bucket.services[service.type_id]=(bucket.services[service.type_id]||0)+amount;}
 };
 for(const row of rows){
  if(seen.has(String(row.accrual_id)))throw new Error('LOGISTICS_DUPLICATE');seen.add(String(row.accrual_id));
  for(const product of row.posting?.products||[]){
   const amount=product.commission?.sale_amount;
   if(amount&&moneyCents(amount)!==0){
    const code=skuMap[String(product.sku)],n=Number(product.quantity);
    if(!Number.isSafeInteger(n)||n<=0)throw new Error('LOGISTICS_QUANTITY');
    if(code){const bucket=bucketFor(code);if(moneyCents(amount)>0)bucket.soldUnits+=n;else bucket.returnedUnits+=n;}else unmapped.add(String(product.sku));
   }
   const services=product.delivery?.services||[];
   for(const service of services)if(!LOGISTICS_TYPES.has(service.type_id)&&![46,60,78,79,102].includes(service.type_id))unknown.add(service.type_id);
   add(row,product,services,row.posting.delivery_schema);
  }
  for(const product of row.item_fees?.fees||[])add(row,product,product.fees||[],null);
 }
 for(const bucket of Object.values(buckets)){
  bucket.units=Object.values(bucket.postings).reduce((sum,event)=>sum+event.quantity,0);
  bucket.average=logisticsPerSale(bucket).average;
 }
 return {items:buckets,unmappedSkus:[...unmapped],unknownDeliveryTypes:[...unknown],accrualCount:rows.length};
}
export async function fetchOzonFinanceSource(cfg,path,body,fetcher=fetch){
 for(let n=0;n<3;n++){
  const r=await fetcher('https://api-seller.ozon.ru'+path,{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  if((r.status===429||r.status>=500)&&n<2){await new Promise(resolve=>setTimeout(resolve,20000));continue;}
  if(!r.ok)throw new Error('LOGISTICS_HTTP_'+r.status);return r.json();
 }
}
export async function fetchOzonAccrualDay(cfg,day,fetcher=fetch){
 const rows=[],cursors=new Set();let cursor='';
 for(let page=0;page<10000;page++){
  const data=await fetchOzonFinanceSource(cfg,'/v1/finance/accrual/by-day',{date:day,last_id:cursor},fetcher);
  if(!Array.isArray(data.accruals))throw new Error('LOGISTICS_RESPONSE');rows.push(...data.accruals);
  if(!data.last_id)return rows;
  if(cursors.has(data.last_id)||page===9999)throw new Error('LOGISTICS_PAGINATION');
  cursor=data.last_id;cursors.add(cursor);
 }
}
export async function syncLogistics(pool,project,days,{
 logger=console,fetcher=fetch,recoverThrough=null,
}={}){
 const table=project==='melori'?'settings':project==='droprise'?'droprise_settings':null;if(!table)throw new Error('PROJECT');
 const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;if(!cfg?.clientId||!cfg.apiKey)throw new Error('LOGISTICS_CREDENTIALS');
 const recoveryDays=new Set();
 if(recoverThrough){
  const {rows:gaps}=await pool.query(`
   with bounds as (
    select min(accrual_day) as first,max(accrual_day) as last
    from app_private.ozon_logistics_days
    where project=$1 and payload->>'accountId'=$2 and payload->>'source'='/v1/finance/accrual/by-day'
      and jsonb_typeof(payload->'accruals')='array'
   )
   select calendar.day::date::text as day
   from bounds cross join lateral generate_series(bounds.first,least(bounds.last,$3::date-7),interval '1 day') calendar(day)
   left join app_private.ozon_logistics_days saved
    on saved.project=$1 and saved.accrual_day=calendar.day::date
   where saved.accrual_day is null or (saved.payload->>'accountId'=$2 and (
    saved.payload->>'source' is distinct from '/v1/finance/accrual/by-day'
    or jsonb_typeof(saved.payload->'accruals') is distinct from 'array'
    or exists (
     select 1 from jsonb_array_elements(case when jsonb_typeof(saved.payload->'accruals')='array'
      then saved.payload->'accruals' else '[]'::jsonb end) entry
     where entry->>'date' is distinct from saved.accrual_day::text
    )
   ))
   order by calendar.day desc limit 7
  `,[project,String(cfg.clientId),recoverThrough]);
  for(const {day} of gaps)recoveryDays.add(day);
  days=[...new Set([...days,...recoveryDays])];
 }
 if(!days.length)return;
 // Используем сохранённый полный каталог, включая архивные offer_id и все SKU источников.
 const snapshot=(await pool.query("select payload from app_private.stock_snapshots where project=$1 and marketplace='ozon' order by snapshot_day desc limit 1",[project])).rows[0]?.payload;
 if(!snapshot?.products?.length)throw new Error('LOGISTICS_NO_CATALOGUE');
 const skuMap={};for(const p of snapshot.products)for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku){const code=String(p.offer_id).split('_')[0];if(skuMap[String(sku)]&&skuMap[String(sku)]!==code)throw new Error('LOGISTICS_SKU_CONFLICT');skuMap[String(sku)]=code;}
 for(const day of days){
  if(isFrozenDay(day)&&!recoveryDays.has(day)&&(await pool.query('select 1 from app_private.ozon_logistics_days where project=$1 and accrual_day=$2',[project,day])).rowCount)continue;
  const rows=await fetchOzonAccrualDay(cfg,day,fetcher);
  const summary=summarizeLogistics(rows,skuMap);
  await pool.query('insert into app_private.ozon_logistics_days(project,accrual_day,payload) values($1,$2,$3) on conflict(project,accrual_day) do update set payload=excluded.payload,updated_at=now()',[project,day,JSON.stringify({v:5,source:'/v1/finance/accrual/by-day',accountId:String(cfg.clientId),...summary,accruals:rows})]);
  logger.info('logistics_day_saved',{project,day,products:Object.keys(summary.items).length,unmapped:summary.unmappedSkus.length,unknownTypes:summary.unknownDeliveryTypes});
 }
}
export async function startLogisticsHistory(pool,{enabled=true,logger=console}={}){
 if(!enabled)return ()=>{};
 await pool.query(await readFile(new URL('./sql/006-logistics-history.sql',import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('./sql/009-ozon-sale-costs.sql',import.meta.url),'utf8'));
 let running=false;
 const tick=async()=>{
  if(running||new Date().getUTCHours()<6)return;running=true;let connection;
  try{
   connection=await pool.connect();if(!(await connection.query('select pg_try_advisory_lock(74380916) as locked')).rows[0].locked)return;
   try{
    const today=moscowDay();
    for(const project of ['droprise','melori']){
     try {
      const refreshed=(await connection.query('select 1 from app_private.ozon_logistics_days where project=$1 and accrual_day=$2 and updated_at::date=current_date',[project,today])).rowCount;
      if(!refreshed){const days=Array.from({length:7},(_,i)=>moscowDay(new Date(Date.now()-i*86400000))).reverse();await syncLogistics(pool,project,days,{logger});}
     } catch {logger.error('logistics_sync_failed',{project});}
    }
    for(const project of ['droprise','melori']){
     try {await syncLogistics(pool,project,[],{logger,recoverThrough:today});}
     catch {logger.error('ozon_finance_history_recovery_failed',{project});}
    }
   }finally{await connection.query('select pg_advisory_unlock(74380916)');}
  }catch{logger.error('logistics_sync_failed');}finally{connection?.release();running=false;}
 };
 void tick();const timer=setInterval(()=>void tick(),3600000);timer.unref();return ()=>clearInterval(timer);
}
