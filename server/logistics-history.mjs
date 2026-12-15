import {atomic,financePlan,flagDay,reconcileDay,registerSource,shift,snapshot} from './finance-history.mjs';
import {taxEntities} from './tax-entities.mjs';
import {readFile} from 'node:fs/promises';
import {moscowDay} from './stock-history.mjs';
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
  if(r.status===429&&path==='/v1/finance/products/buyout'){
   const seconds=Number(r.headers?.get('retry-after'));
   if(seconds>20)throw Object.assign(new Error('LOGISTICS_HTTP_429'),{retryAfterMs:seconds*1000});
  }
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
function accrualSnapshot(rows) {
 return snapshot(rows.map(row=>[row.accrual_id,
   row.non_item_fee?'fee:'+row.non_item_fee.type_id:row.posting?'posting':row.item_fees?'item_fees':'other',
   moneyCents(row.total_amount),row]));
}

async function commitAccruals(db,table,stream,project,day,payload,now) {
 const {accountId,accruals}=payload;
 const fresh=accrualSnapshot(accruals);
 return atomic(db,async()=>{
  const cfg=(await db.query(`select value->>'clientId' as id from ${table} where key='ozCfg' for share`)).rows[0];
  if(cfg?.id!==accountId) throw Error('OZON_ACCOUNT_CHANGED');
  const previous=(await db.query(`select payload from app_private.ozon_logistics_days
    where project=$1 and accrual_day=$2 for update`,[project,day])).rows[0]?.payload;
  if(previous?.accountId && previous.accountId!==accountId) throw Error('OZON_ACCOUNT_MISMATCH');
  let baseline;
  if(previous?.accruals?.every?.(r=>r.date===day && r.accrual_id && r.total_amount)) {
   baseline=accrualSnapshot(previous.accruals);
  }
  if(previous && !previous.accountId && (!accruals.length || !baseline || baseline.digest!==fresh.digest))
    throw Error('OZON_LEGACY_UNVERIFIED');
  const archive=(await db.query(`select item->>'financeCents' as cents
    from app_private.ozon_finance_pilots p cross join lateral jsonb_array_elements(p.payload->'daily') item
    where p.project=$1 and p.account_id=$2 and item->>'day'=$3`,[project,accountId,day])).rows[0];
  if(archive && Number(archive.cents)!==Object.values(fresh.lines).reduce((a,b)=>a+b,0))
    throw Error('OZON_ARCHIVE_MISMATCH');
  if(!await reconcileDay(db,stream,day,now,fresh,{previous,baseline,nonempty:!!previous?.accruals?.length})) return;
  await db.query(`insert into app_private.ozon_logistics_days(project,accrual_day,payload)
    values($1,$2,$3) on conflict(project,accrual_day) do update set payload=excluded.payload,updated_at=now()`,
    [project,day,JSON.stringify(payload)]);
 });
}

export async function syncLogistics(pool,project,days,{
 logger=console,fetcher=fetch,recoverThrough=null,scheduled=false,now=new Date(),
}={}){
 const table=project==='melori'?'settings':project==='droprise'?'droprise_settings':null;if(!table)throw new Error('PROJECT');
 const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;if(!cfg?.clientId||!cfg.apiKey)throw new Error('LOGISTICS_CREDENTIALS');
 const account=taxEntities.find(e=>e.ozon?.project===project)?.ozon.accountId;
 if(account!==String(cfg.clientId)) throw Error('OZON_ACCOUNT_MISMATCH');
 const stream=await registerSource(pool,project,'ozon',account,'accruals');
 if(scheduled) {
  days=(await financePlan(pool,stream,now,{current:true})).slice(0,12);
  recoverThrough=shift(moscowDay(now),-91);
 }
 if(recoverThrough){
  const {rows:gaps}=await pool.query(`
   with bounds as (
    select min(accrual_day) as first,max(accrual_day) as last
    from app_private.ozon_logistics_days
    where project=$1 and payload->>'accountId'=$2 and payload->>'source'='/v1/finance/accrual/by-day'
      and jsonb_typeof(payload->'accruals')='array'
   )
   select calendar.day::date::text as day
   from bounds cross join lateral generate_series(bounds.first,least(bounds.last,$3::date),interval '1 day') calendar(day)
   left join app_private.ozon_logistics_days saved
    on saved.project=$1 and saved.accrual_day=calendar.day::date
   where not exists (select 1 from app_private.finance_days d where d.stream=$4
    and d.day=calendar.day::date and d.attempted_at>$5::timestamptz-interval '7 days')
   and (saved.accrual_day is null or (
    saved.payload->>'accountId' is null and saved.payload->>'source'='/v1/finance/accrual/by-day'
    and jsonb_typeof(saved.payload->'accruals')='array'
   ) or (saved.payload->>'accountId'=$2 and (
    saved.payload->>'source' is distinct from '/v1/finance/accrual/by-day'
    or jsonb_typeof(saved.payload->'accruals') is distinct from 'array'
    or exists (
     select 1 from jsonb_array_elements(case when jsonb_typeof(saved.payload->'accruals')='array'
      then saved.payload->'accruals' else '[]'::jsonb end) entry
     where entry->>'date' is distinct from saved.accrual_day::text
    )
   )))
   order by calendar.day desc limit 7
  `,[project,account,recoverThrough,stream,now]);
  days=[...new Set([...days,...gaps.map(x=>x.day)])];
 }
 if(!days.length)return;
 // Используем сохранённый полный каталог, включая архивные offer_id и все SKU источников.
 const snapshot=(await pool.query(`select payload from app_private.stock_snapshots where project=$1 and marketplace='ozon'
    and account_id=$2 order by snapshot_day desc limit 1`,[project,account])).rows[0]?.payload;
 if(!snapshot?.products?.length)throw new Error('LOGISTICS_NO_CATALOGUE');
 const skuMap={};for(const p of snapshot.products)for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku){const code=String(p.offer_id).split('_')[0];if(skuMap[String(sku)]&&skuMap[String(sku)]!==code)throw new Error('LOGISTICS_SKU_CONFLICT');skuMap[String(sku)]=code;}
 for(const day of days){
  try {
   const rows=await fetchOzonAccrualDay(cfg,day,fetcher);
   if(rows.some(row=>row.date!==day))throw new Error('LOGISTICS_DAY');
   const summary=summarizeLogistics(rows,skuMap);
   await commitAccruals(pool,table,stream,project,day,
    {v:5,source:'/v1/finance/accrual/by-day',accountId:account,...summary,accruals:rows},now);
  } catch(error) {
   if(error.message==='OZON_LEGACY_UNVERIFIED') {
    await flagDay(pool,stream,day,now,error.message);
    logger.warn('ozon_legacy_day_unverified',{project,day});
    continue;
   }
   if(!scheduled) throw error;
   const reason=/^(LOGISTICS|OZON|FINANCE)_[A-Z_0-9]+$/.test(error.message)?error.message:'OZON_FAILED';
   await flagDay(pool,stream,day,now,reason);
   logger.error('ozon_day_failed',{project,day,reason});
   if(/HTTP_|ACCOUNT/.test(reason)) break;
  }
 }
}
export async function startLogisticsHistory(pool,{enabled=true,logger=console}={}){
 if(!enabled)return ()=>{};
 await pool.query(await readFile(new URL('./sql/006-logistics-history.sql',import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('./sql/009-ozon-sale-costs.sql',import.meta.url),'utf8'));
 let running=false;
 const tick=async()=>{
  if(running)return;running=true;let connection;
  try{
   connection=await pool.connect();if(!(await connection.query('select pg_try_advisory_lock(74380916) as locked')).rows[0].locked)return;
   try{
    for(const project of ['droprise','melori']){
     try {await syncLogistics(connection,project,[],{logger,scheduled:true});}
     catch {logger.error('logistics_sync_failed',{project});}
    }
   }finally{await connection.query('select pg_advisory_unlock(74380916)');}
  }catch{logger.error('logistics_sync_failed');}finally{connection?.release();running=false;}
 };
 void tick();const timer=setInterval(()=>void tick(),5*60000);timer.unref();return ()=>clearInterval(timer);
}
