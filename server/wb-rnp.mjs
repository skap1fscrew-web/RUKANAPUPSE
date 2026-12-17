import {addCarts,enrichFrozenCarts} from './ad-carts.mjs';
import {atomic,batch,calendar,financePlan,flagDay,recalculateFinance,reconcileDay,registerSource,snapshot} from './finance-history.mjs';
import {addWbAccrualRow, buildWbAccrualHistory, newWbAccrual, wbAccrualFields, WB_ACCRUALS_VERSION} from './wb-rnp-accruals.mjs';
import {taxEntities} from './tax-entities.mjs';
import {refreshWbRoi} from './wb-economics-history.mjs';
import {historyDay,isFrozenDay} from './history-policy.mjs';
import {isDeepStrictEqual} from 'node:util';
import {collectOrderFunnel,nextFunnelPair} from './wb-order-funnel.mjs';
import {collectWbAbcOrders, mergeWbAbcHistory, WB_ABC_ORDERS_KEY} from './product-abc.mjs';
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const finite=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
const stamp=()=>new Date().toISOString();
const tableFor=project=>project==='melori'?'settings':'droprise_settings';
const read=async(pool,table,key)=>(await pool.query(`select value from ${table} where key=$1`,[key])).rows[0]?.value;
const save=async(pool,table,key,value)=>pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,[key,JSON.stringify(value)]);
async function wbRequest(fetcher,url,token,body){const r=await fetcher(url,{method:body?'POST':'GET',headers:{Authorization:token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});if(r.status===204)return null;if(!r.ok)throw Error('WB_HTTP_'+r.status);return r.json();}
export function financeDays(rows){
 const days={},units={};const seen=new Set();
 for (const row of rows) {
  if (seen.has(row.rrdId)) continue;
  seen.add(row.rrdId);
  const day = String(row.rrDate || '').slice(0,10);
  const nm = String(row.nmId || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || row.currency !== 'RUB') continue;
  const entry = days[day] ??= {items:{},complete:true,source:'WB Finance daily · rrDate',accrualsVersion:WB_ACCRUALS_VERSION};
  if (!/^\d+$/.test(nm) || Number(nm) === 0) {
    if (['forPay','deliveryService','paidStorage','deduction','paidAcceptance','penalty','additionalPayment','cashbackAmount','cashbackCommissionChange','cashbackDiscount'].some(field => Number(row[field]))) {
      entry.hasUnallocatedCharges = true;
      addWbAccrualRow(entry.account ??= newWbAccrual(),row);
    }
    continue;
  }
  const item = entry.items[nm] ??= {expenseCents:0,units:0,commissionWeight:0,commissionSum:0,accruals:newWbAccrual()};
  addWbAccrualRow(item.accruals,row);
  if(finite(row.deliveryService)&&Number(row.deliveryService)!==0){item.expenseCents+=Math.round(Number(row.deliveryService)*100);const id=row.srid||row.shkId;if(id){const key=day+':'+nm;const set=units[key]||=new Map();set.set(String(id),Math.max(set.get(String(id))||0,Number(row.deliveryAmount)||0,Number(row.returnAmount)||0));}}
  if(row.docTypeName==='Продажа'&&Number(row.quantity)>0&&Number(row.retailPriceWithDisc)>0&&finite(row.commissionPercent)){const weight=Number(row.retailPriceWithDisc)*Number(row.quantity);item.commissionWeight+=weight;item.commissionSum+=weight*Number(row.commissionPercent);}
 }
 for(const[day,entry]of Object.entries(days))for(const[nm,item]of Object.entries(entry.items)){item.units=[...(units[day+':'+nm]?.values()||[])].reduce((a,b)=>a+b,0);item.average=item.units>0&&item.expenseCents>=0?item.expenseCents/100/item.units:null;item.commission=item.commissionWeight>0?item.commissionSum/item.commissionWeight:null;delete item.commissionWeight;delete item.commissionSum;}
 return days;
}
export async function collectWbFinance(token,from,to,{fetcher=fetch,wait=pause,raw=false}={}){
 const rows=[];let cursor=0;
 for(let page=0;page<100;page++){
  const data=await wbRequest(fetcher,'https://finance-api.wildberries.ru/api/finance/v1/sales-reports/detailed',token,{dateFrom:from,dateTo:to,period:'daily',limit:100000,rrdId:cursor,fields:['rrdId','rrDate','currency','nmId','deliveryService','deliveryAmount','returnAmount','srid','shkId','docTypeName','quantity','retailPriceWithDisc','commissionPercent',...wbAccrualFields]});
  if(data===null)return raw?rows:financeDays(rows);
  if(!Array.isArray(data)||!data.length)throw Error('WB_FINANCE_INCOMPLETE');
  const next=Number(data.at(-1).rrdId);if(!Number.isSafeInteger(next)||next<=cursor)throw Error('WB_FINANCE_CURSOR');cursor=next;rows.push(...data);await wait(61000);
 }throw Error('WB_FINANCE_PAGES');
}
export async function refreshWbFinance(db,project,account,token,{now,fetcher,wait}) {
 const table=tableFor(project);
 const owner=(await db.query(`select 1 from app_private.finance_sources
   where project=$1 and market='wb' and account<>$2 limit 1`,[project,account])).rows[0];
 if(owner)throw Error('WB_ACCOUNT_CHANGED');
 const stream=await registerSource(db,project,'wb',account,'daily');
 const range=batch(await financePlan(db,stream,now),28);
 if(!range)return false;
 const {from,to}=range;
 const rows=await collectWbFinance(token,from,to,{fetcher,wait,raw:true});
 const positions=new Map(),seen=new Set(),incomplete=new Set();
 for(const row of rows) {
  const day=String(row.rrDate).slice(0,10),id=String(row.rrdId);
  if(!/^\d+$/.test(id)||seen.has(id)||day<from||day>to||row.currency!=='RUB')throw Error('WB_FINANCE_ROW');
  seen.add(id);
  const item=newWbAccrual();
  addWbAccrualRow(item,row);
  if(item.incomplete)incomplete.add(day);
  if(!positions.has(day))positions.set(day,[]);
  positions.get(day).push([id,row.sellerOperName,item.amountCents,row]);
 }
 const values=financeDays(rows);
 await atomic(db,async()=>{
  const current=await db.query(`select value from ${table} where key in ('wbApiKey','wbAdKey') for share`);
  if(!current.rows.some(row=>row.value===token))throw Error('WB_CREDENTIALS_CHANGED');
  for(const day of calendar(from,to)) {
   const key='wbFinanceDay:'+day;
   const previous=await read(db,table,key);
   if(previous?.accountId && previous.accountId!==account)throw Error('WB_ACCOUNT_CHANGED');
   if(incomplete.has(day)||!positions.has(day)) {
    await flagDay(db,stream,day,now,incomplete.has(day)?'WB_INCOMPLETE':'WB_NO_REPORT');
    continue;
   }
   const fresh=snapshot(positions.get(day));
   if(!await reconcileDay(db,stream,day,now,fresh,{previous}))continue;
   const value={...values[day],accountId:account};
   if(!isDeepStrictEqual({...previous,checkedAt:null},{...value,checkedAt:null}))
    await save(db,table,key,{...value,checkedAt:now.toISOString()});
  }
 });
 return true;
}

export function advertisingDays(data,days){
 const result=Object.fromEntries(days.map(day=>[day,{items:{},complete:true,spendComplete:true,source:'WB advert-api fullstats'}]));
 if(!Array.isArray(data))throw Error('WB_AD_RESPONSE');
 for(const campaign of data)for(const day of campaign.days||[]){
  const key=String(day.date).slice(0,10);
  if(!result[key])continue;
  const {items}=result[key];
  for(const app of day.apps||[])for(const nm of app.nms||app.nm||[]){
   const id=String(nm.nmId??nm.nmid??''),views=Number(nm.views),clicks=Number(nm.clicks);
   if(!id||!finite(nm.views)||!finite(nm.clicks)||![views,clicks].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('WB_AD_METRICS');
   const item=items[id]??{views:0,clicks:0,spendCents:0};
   addCarts(item,nm.atbs,!items[id]);
   items[id]=item;
   item.views+=views;item.clicks+=clicks;
   if(finite(nm.sum)&&Number(nm.sum)>=0)item.spendCents+=Math.round(Number(nm.sum)*100);
   else result[key].spendComplete=false;
  }
 }
 for(const day of Object.values(result))day.cartsComplete=Object.values(day.items).every(item=>item.carts!=null);
 return result;
}
export async function collectWbAdvertising(token,from,to,{fetcher=fetch,wait=pause}={}){
 const listed=await wbRequest(fetcher,'https://advert-api.wildberries.ru/adv/v1/promotion/count',token);if(!Array.isArray(listed?.adverts))throw Error('WB_AD_CAMPAIGNS');const ids=[...new Set(listed.adverts.filter(group=>[7,9,11].includes(group.status)).flatMap(group=>(group.advert_list||[]).map(row=>row.advertId)).filter(Boolean))],data=[];
 for(let i=0;i<ids.length;i+=50){if(i)await wait(21000);const part=await wbRequest(fetcher,`https://advert-api.wildberries.ru/adv/v3/fullstats?ids=${ids.slice(i,i+50).join(',')}&beginDate=${from}&endDate=${to}`,token);if(part!==null&&!Array.isArray(part))throw Error('WB_AD_RESPONSE');if(part)data.push(...part);}
 const days=[];for(let day=from;day<=to;day=shift(day,1))days.push(day);return advertisingDays(data,days);
}
export async function collectWbForecast(token,nmIds,from,to,{fetcher=fetch,wait=pause}={}){
 const items={};for(let offset=0;offset<10000;offset+=1000){if(offset)await wait(21000);const data=await wbRequest(fetcher,'https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products',token,{selectedPeriod:{start:from,end:to},nmIds,skipDeletedNm:false,orderBy:{field:'openCard',mode:'desc'},limit:1000,offset});if(!Array.isArray(data?.data?.products))throw Error('WB_FORECAST_RESPONSE');for(const row of data.data.products){const stat=row.statistic?.selected,nm=row.product?.nmId;if(!nm||!stat||!Number.isInteger(stat.buyoutCount)||!Number.isInteger(stat.cancelCount)||stat.buyoutCount<0||stat.cancelCount<0)throw Error('WB_FORECAST_FIELDS');const total=stat.buyoutCount+stat.cancelCount;items[nm]={sales:stat.buyoutCount,returns:stat.cancelCount,percent:total>0?stat.buyoutCount/total*100:null};}if(data.data.products.length<1000)return {from,to,items,complete:true,source:'WB Sales Funnel · когорта по дате заказа, выкупы / (выкупы + отмены)'};}
 throw Error('WB_FORECAST_PAGES');
}
export async function saveWbAdvertisingSpend(pool,table,incoming,today){
 const client=await pool.connect();try{await client.query('begin');const prior=Object.fromEntries((await client.query(`select key,value from ${table} where key in ('wbAdSpend','wbAdMeta') for update`)).rows.map(x=>[x.key,x.value])),spend={...(prior.wbAdSpend||{})},meta={...(prior.wbAdMeta||{})};
 for(const[day,value]of Object.entries(incoming)){if(!value.complete||!value.spendComplete||(isFrozenDay(day,today)&&meta[day]))continue;for(const key of Object.keys(spend))if(key.split(':')[1]===day)delete spend[key];for(const[nm,item]of Object.entries(value.items))spend[nm+':'+day]=item.spendCents/100;meta[day]=today;}
 for(const[key,value]of [['wbAdSpend',spend],['wbAdMeta',meta]])if(!isDeepStrictEqual(prior[key]||{},value))await client.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,[key,JSON.stringify(value)]);await client.query('commit');
 }catch(error){await client.query('rollback');throw error;}finally{client.release();}
}
export function mergeClosedWbAds(old,fresh) {
 if(!old?.complete)return fresh;
 if(!old.items || !fresh.complete)return old;
 const enriched=old.cartsComplete?{}:enrichFrozenCarts(old.items,fresh.items);
 const items={...(enriched.items??old.items)};
 const matches=Object.keys(items).length===Object.keys(fresh.items).length &&
   Object.entries(items).every(([nm,item])=>{
    const updated=fresh.items[nm];
    return updated && updated.clicks===item.clicks && updated.views===item.views &&
      Number.isSafeInteger(updated.spendCents) && updated.spendCents>=0;
   });
 if(!old.spendComplete && fresh.spendComplete && matches) {
  for(const [nm,item] of Object.entries(items))items[nm]={...item,spendCents:fresh.items[nm].spendCents};
  return {...old,...enriched,items,spendComplete:true};
 }
 return {...old,...enriched};
}

async function saveAdDays(pool,table,incoming,today) {
 const accepted={};
 for (const [day,value] of Object.entries(incoming)) {
  const key='wbFunnelDay:'+day;
  const old=await read(pool,table,key);
  // Не теряем карточки и суммы, если WB прислал сокращённый ответ.
  const lost=old?.complete && Object.entries(old.items||{}).some(([nm,i])=>
    (i.spendCents>0 && !(value.items?.[nm]?.spendCents>0)) ||
    (i.views>0 && !(value.items?.[nm]?.views>0)));
  const next=lost?old:isFrozenDay(day,today)&&old?.complete?mergeClosedWbAds(old,value):
    old?.spendComplete&&!value.spendComplete?old:{...value,checkedAt:stamp()};
  if(!isDeepStrictEqual(old,next))await save(pool,table,key,next);
  accepted[day]=next;
 }
 return accepted;
}
export async function loadWbProducts(pool,project) {
 const table = project === 'melori' ? 'products' : 'droprise_products';
 const {rows} = await pool.query(`select data from ${table}`);
 return rows.map(({data}) => data).filter(p => !p.deletedAt && /^\d+$/.test(String(p.wb || '')));
}
// Заказы прошлых дней меняются после отмен. Один снимок для Сводки и ABC.
export function wbOrdersDue(sync,now) {
 const time=now.getTime();
 if(sync?.nextAt>time)return false;
 const checked=Date.parse(sync?.checkedAt);
 return !sync?.sellerAmounts || sync.to!==shift(historyDay(now),-1) ||
   !Number.isFinite(checked) || time-checked>=2*3600000;
}

// Кэш проверки привязан к конкретному ключу и проекту, живёт только в памяти.
const owners=new Map();
export async function wbSeller(project,token,surname,fetcher,now){
 const found=owners.get(project);
 if(found?.token===token && found.fetcher===fetcher && now>=found.at && now-found.at<3600000)return found.seller;
 const seller=await wbRequest(fetcher,'https://common-api.wildberries.ru/api/v1/seller-info',token);
 if(!seller?.sid||!surname||!seller.name?.includes(surname))throw Error('WB_ACCOUNT_MISMATCH');
 owners.set(project,{token,fetcher,seller,at:+now});
 return seller;
}
export async function refreshWbRnp(pool,project,{fetcher=fetch,wait=pause,now=new Date(),forecastLimit=2,loadFunction,financeDb}={}){
 const table=tableFor(project),today=historyDay(now);
 const owner = taxEntities.find(({wb}) => wb?.project === project);
 const ownerSurname = owner?.name.split(' ')[1];
 const settings=Object.fromEntries((await pool.query(`select key,value from ${table} where key in ('wbApiKey','wbAdKey')`)).rows.map(x=>[x.key,x.value]));const tokens=[...new Set([settings.wbApiKey,settings.wbAdKey].filter(x=>typeof x==='string'&&x))];if(!tokens.length)return;
 const sync=await read(pool,table,'wbRnpSync')||{};
 let token,sellerId;for(const candidate of tokens){try{const seller=await wbSeller(project,candidate,ownerSurname,fetcher,now);token=candidate;sellerId=seller.sid;break;}catch(error){if(error.message==='WB_ACCOUNT_MISMATCH')throw error;}}
 if(!token)throw Error('WB_CREDENTIALS');
 const products=await loadWbProducts(pool,project),ids=[...new Set(products.map(p=>Number(p.wb)))].filter(id=>Number.isSafeInteger(id)&&id>0);
 if(loadFunction && ids.length && wbOrdersDue(sync.abcOrders,now)){
  try{
   const snapshot=await collectWbAbcOrders(await loadFunction('wb-orders'),token,ids,today);
   const previous=await read(pool,table,WB_ABC_ORDERS_KEY);
   await save(pool,table,WB_ABC_ORDERS_KEY,mergeWbAbcHistory(previous,snapshot));
   sync.abcOrders={to:snapshot.to,sellerAmounts:true,checkedAt:stamp()};
  }catch(error){
   sync.abcOrders={...sync.abcOrders,error:/^WB_ABC_[A-Z_0-9]+$/.test(error.message)?error.message:'WB_ABC_FAILED',nextAt:Date.now()+60*60000};
  }
  await save(pool,table,'wbRnpSync',sync);
 }
 const versions = {finance:{accrualsVersion:WB_ACCRUALS_VERSION},advertising:{spendVersion:1,cartVersion:1}};
 const ready = key => {
  const prior = sync[key];
  if (!prior?.nextAt || Date.now() >= prior.nextAt) return true;
  return !!prior.checkedAt && !prior.error &&
    Object.entries(versions[key] ?? {}).some(([field,version]) => prior[field] !== version);
 };
 let usedAnalytics=false;
 if(sellerId && ready('orderFunnel')) {
  try {
   const {rows}=await pool.query(`select key,value->>'checkedAt' as checked,
     value->>'complete'='true' as complete from ${table}
     where key between $1 and $2`,['wbOrderAnalyticsDay:'+shift(today,-364),'wbOrderAnalyticsDay:'+today]);
   const day=nextFunnelPair(rows,now);
   if(day) {
    usedAnalytics=true;
    const values=await collectOrderFunnel(day,body=>wbRequest(fetcher,
      'https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products',token,body),wait);
    const entries={};
    for(const [date,items] of Object.entries(values)) {
     if(date<'2026-04-01')continue;
     entries['wbOrderAnalyticsDay:'+date]={items,complete:true,source:'WB Sales Funnel',checkedAt:stamp(),accountId:String(sellerId)};
    }
    const client=financeDb??await pool.connect();
    try {await saveOrderFunnel(client,project,entries,token,String(sellerId));}
    finally {if(!financeDb)client.release();}
    sync.orderFunnel={checkedAt:stamp(),day};
    await save(pool,table,'wbRnpSync',sync);
   }
  } catch(error) {
   sync.orderFunnel={error:/^[A-Z_0-9]+$/.test(error.message)?error.message:'WB_FUNNEL_FAILED',nextAt:Date.now()+15*60000};
   await save(pool,table,'wbRnpSync',sync);
  }
 }
 if(ready('finance')) {
  try {
   if(!sellerId)throw Error('WB_ACCOUNT_ID');
   const db=financeDb??await pool.connect();
   let updated;
   try {updated=await refreshWbFinance(db,project,String(sellerId),token,{now,fetcher,wait});}
   finally {if(!financeDb) db.release();}
   sync.finance={...versions.finance,checkedAt:updated?stamp():sync.finance?.checkedAt,
     nextAt:Date.now()+(updated?65000:15*60000)};
  } catch(error) {
   sync.finance={error:/^[A-Z_0-9]+$/.test(error.message)?error.message:'WB_COLLECTION_FAILED',nextAt:Date.now()+15*60000};
  }
  await save(pool,table,'wbRnpSync',sync);
 }
 if(ready('advertising')) {
  try {
   const first=sync.advertising?.cartVersion!==1;
   // Расширяем один запрос до первого пропуска в пределах 31 дня.
   const from=shift(today,-30),regular=shift(today,first?-14:-7);
   const saved=await pool.query(`select key from ${table} where key between $1 and $2
    and value->>'complete'='true' and value->>'spendComplete'='true'`,
    ['wbFunnelDay:'+from,'wbFunnelDay:'+regular]);
   const readyDays=new Set(saved.rows.map(row=>row.key.slice(-10)));
   const start=calendar(from,regular).find(day=>!readyDays.has(day))??regular;
   const advertisingToken=settings.wbAdKey||token;
   if(advertisingToken!==token){
    const adOwner=await wbRequest(fetcher,'https://common-api.wildberries.ru/api/v1/seller-info',advertisingToken);
    if(!adOwner?.sid||String(adOwner.sid)!==String(sellerId))throw Error('WB_ACCOUNT_MISMATCH');
   }
   const values=await collectWbAdvertising(advertisingToken,start,today,{fetcher,wait});
   const accepted=await saveAdDays(pool,table,values,today);
   await saveWbAdvertisingSpend(pool,table,accepted,today);
   sync.advertising={checkedAt:stamp(),nextAt:Date.now()+3600000,...versions.advertising};
  }catch(error){
   sync.advertising={error:/^[A-Z_0-9]+$/.test(error.message)?error.message:'WB_COLLECTION_FAILED',nextAt:Date.now()+15*60000};
  }
  await save(pool,table,'wbRnpSync',sync);
 }
 if(!ids.length)return;
 await recalculateFinance(pool,project,'wb',today,affected=>refreshWbRoi(pool,project,{today,affected}));
 let count=0;if(!ready('forecast'))return;
 if(usedAnalytics && forecastLimit)await wait(21000);
 for(const window of [7,28])for(let day=today;day>=shift(today,-13)&&count<forecastLimit;day=shift(day,-1)){
  if(count>=forecastLimit)break;const key=`wbForecast:${window}:${day}`,old=await read(pool,table,key);if(old?.complete&&(isFrozenDay(day,today)||Date.now()-Date.parse(old.checkedAt)<6*3600000))continue;
  try{if(count)await wait(21000);const value=await collectWbForecast(token,ids,shift(day,-window),shift(day,-1),{fetcher,wait});await save(pool,table,key,{...value,checkedAt:stamp()});sync.forecast={checkedAt:stamp()};await save(pool,table,'wbRnpSync',sync);count++;}
  catch(error){sync.forecast={error:/^[A-Z_0-9]+$/.test(error.message)?error.message:'WB_FORECAST_FAILED',nextAt:Date.now()+15*60000};await save(pool,table,'wbRnpSync',sync);return;}
 }
}
export function startWbRnp(pool,{loadFunction}={}){let running=false;const tick=async()=>{if(running)return;running=true;let c;try{c=await pool.connect();if(!(await c.query('select pg_try_advisory_lock(74380931) as locked')).rows[0].locked)return;for(const project of ['droprise','melori']){try{await refreshWbRnp(pool,project,{loadFunction,financeDb:c});}catch{console.error('wb_rnp_failed',project);}}}catch{console.error('wb_rnp_worker_failed');}finally{if(c){await c.query('select pg_advisory_unlock(74380931)').catch(()=>{});c.release();}running=false;}};void tick();const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);}
export async function saveOrderFunnel(client,project,entries,token,sellerId) {
 const table=tableFor(project);
 await atomic(client,async()=>{
  const credentials=await client.query(`select value from ${table} where key in ('wbApiKey','wbAdKey') for share`);
  if(!credentials.rows.some(row=>row.value===token))throw Error('WB_CREDENTIALS_CHANGED');
  for(const [key,value] of Object.entries(entries)){
   if(value.accountId!==sellerId||!/^wbOrderAnalyticsDay:\d{4}-\d{2}-\d{2}$/.test(key))throw Error('WB_ACCOUNT_CHANGED');
   const previous=await read(client,table,key);
   if(previous?.accountId && previous.accountId!==sellerId)throw Error('WB_ACCOUNT_CHANGED');
   if(previous?.complete && Object.entries(previous.items??{}).some(([nm,i])=>i.orders>0&&!Object.hasOwn(value.items,nm)))
    throw Error('WB_FUNNEL_TRUNCATED');
   if(previous?.complete && Date.parse(previous.checkedAt)>Date.parse(value.checkedAt))continue;
   await save(client,table,key,value);
  }
 });
}

export async function loadWbRnp(pool,project,from,to,window=7) {
 const table=tableFor(project),days={};
 const sources={'wbFinanceDay:':'finance','wbFunnelDay:':'advertising',
   [`wbForecast:${window}:`]:'forecast','wbRoiDay:':'roi','wbOrderAnalyticsDay:':'orderFunnel'};
 const prefixes=Object.keys(sources);
 const ranges=prefixes.map((_,i)=>`(key between $${2*i+1} and $${2*i+2})`).join(' or ');
 const {rows}=await pool.query(`select key,value from ${table} where ${ranges} or key='wbRnpSync'`,
   prefixes.flatMap(prefix=>[prefix+from,prefix+to]));
 let sync={};
 for(const {key,value} of rows) {
  if(key==='wbRnpSync'){sync=value;continue;}
  const day=key.slice(-10),source=sources[key.slice(0,-10)];
  if(!source || day>historyDay())continue;
  const entry=days[day]??={};
  entry[source]=source==='orderFunnel'?{complete:value.complete,items:value.items,checkedAt:value.checkedAt}:value;
 }
 return {days,sync};
}

export async function loadWbRnpAccruals(pool,project,from,to,showProfit) {
 const [history,products] = await Promise.all([loadWbRnp(pool,project,from,to),loadWbProducts(pool,project)]);
 return buildWbAccrualHistory(pool,project,from,to,history,products,showProfit);
}
