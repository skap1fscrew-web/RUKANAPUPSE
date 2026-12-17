import {yandexTransitSnapshot} from './yandex-card-stock.mjs';
import {historyDay,isFrozenDay} from './history-policy.mjs';
import {yandexEconomics} from '../src/lib/yandexEconomics.js';
import {isDeepStrictEqual} from 'node:util';
import {YM_CLIENT,YM_CAMPAIGNS,verifyYmCampaigns} from './yandex-scope.mjs';
import {overlayYandexLogistics,refreshYandexLogistics} from './yandex-logistics.mjs';
import {refreshRealization,addYmRealization} from './yandex-realization.mjs';
export {YM_CLIENT,YM_CAMPAIGNS,verifyYmCampaigns} from './yandex-scope.mjs';
const BASE='https://api.partner.market.yandex.ru';
export const shiftYm=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const pause=ms=>new Promise(r=>setTimeout(r,ms)),stamp=()=>new Date().toISOString();
const number=v=>v==null||v===''?null:Number(v),finite=v=>number(v)!=null&&Number.isFinite(number(v)),codeOf=v=>String(v||'').trim().split('_')[0];
const read=async(pool,key)=>(await pool.query('select value from droprise_settings where key=$1',[key])).rows[0]?.value;
const save=async(pool,key,value)=>pool.query('insert into droprise_settings(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()',[key,JSON.stringify(value)]);
const dayOf=value=>{const s=String(value||'');if(!s.includes('T'))return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:null;const ms=Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(s)?s:s+'+03:00');return Number.isFinite(ms)?historyDay(new Date(ms)):null;};
async function request(cfg,path,body,{fetcher=fetch}={}){const r=await fetcher(BASE+path,{method:body?'POST':'GET',headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('YM_HTTP_'+r.status);const data=await r.json();if(data.status==='ERROR'||data.errors?.length)throw Error('YM_API_ERROR');return data;}
export async function collectYmOrders(cfg,from,to,{fetcher=fetch,wait=pause,updates=false}={}){
 const campaigns=verifyYmCampaigns(await request(cfg,'/v2/campaigns',null,{fetcher}),cfg),rows=[],seenOrders=new Set();
 for(const c of campaigns){let cursor;const cursors=new Set();for(let page=0;page<500;page++){
  const query=new URLSearchParams({limit:200,...(cursor?{pageToken:cursor}:{})}),body=updates?{updateFrom:from,updateTo:to}:{dateFrom:from,dateTo:to};const data=await request(cfg,`/v2/campaigns/${c.id}/stats/orders?${query}`,body,{fetcher});
  if(!Array.isArray(data.result?.orders))throw Error('YM_ORDERS_RESPONSE');for(const o of data.result.orders){if(!o.id||!Array.isArray(o.items))throw Error('YM_ORDER_FIELDS');if(seenOrders.has(String(o.id)))throw Error('YM_DUPLICATE_ORDER');if(!updates&&(String(o.creationDate).slice(0,10)<from||String(o.creationDate).slice(0,10)>to))throw Error('YM_ORDER_RANGE');seenOrders.add(String(o.id));rows.push({campaignId:c.id,id:String(o.id),creationDate:o.creationDate,status:o.status,statusUpdateDate:o.statusUpdateDate,currency:o.currency,fake:o.fake===true,items:o.items.map(i=>({shopSku:i.shopSku,count:i.count,prices:i.prices,details:i.details,marketSku:i.marketSku})),commissions:o.commissions||[]});}
  const next=data.result.paging?.nextPageToken;if(!next)break;if(cursors.has(next)||page===499)throw Error('YM_ORDERS_CURSOR');cursors.add(next);cursor=next;await wait(300);
 }}return {campaigns,orders:rows,from,to,checkedAt:stamp(),complete:true};
}
export function ymPrices(item){if(!Number.isInteger(item.count)||item.count<=0||!Array.isArray(item.prices))return null;const prices={};for(const p of item.prices){if(!['BUYER','CASHBACK','MARKETPLACE'].includes(p.type)||!finite(p.costPerItem)||p.costPerItem<0||prices[p.type]!=null)return null;prices[p.type]=finite(p.total)&&Number(p.total)>=0?Math.round(Number(p.total)*100)/item.count:Math.round(p.costPerItem*100);}if(prices.BUYER==null)return null;const buyer=prices.BUYER+(prices.CASHBACK||0);return {buyer,before:buyer+(prices.MARKETPLACE||0)};}
const cancelled=status=>String(status).startsWith('CANCELLED_');
const LOGISTICS=new Set(['DELIVERY_TO_CUSTOMER','EXPRESS_DELIVERY_TO_CUSTOMER','CROSSREGIONAL_DELIVERY','SORTING','INTAKE_SORTING','RETURN_PROCESSING','AGENCY_COMMISSION_3PL']);
export function mergeYmOrders(previous,incoming){const result=new Map(previous.map(o=>[String(o.id),o]));for(const row of incoming){const old=result.get(String(row.id));if(old&&old.campaignId!==row.campaignId)throw Error('YM_ORDER_OWNER_CHANGED');const deliveredAt=old?.deliveredAt||(old?.status==='DELIVERED'?dayOf(old.statusUpdateDate):null)||(row.status==='DELIVERED'?dayOf(row.statusUpdateDate):null);result.set(String(row.id),{...row,...(deliveredAt?{deliveredAt}:{})});}return [...result.values()];}
export function aggregateYmDays(orders,codes,from,to){
 const days={};for(let d=from;d<=to;d=shiftYm(d,1))days[d]={day:d,complete:true,items:{},issues:[],dateBasis:'order-created',source:'Яндекс Маркет stats/orders · только магазины Москвина'};
 const allowed=new Set(codes),seen=new Set();const item=(day,code)=>days[day].items[code]||=( {orders:0,orderSumCents:0,buyerSumCents:0,priceUnits:0,priceMissing:0,sales:0,logisticsCents:0,logisticsUnits:0,feeCents:0,feeBaseCents:0,boostSalesCents:0,financeUnallocated:false} );
 for(const o of orders){if(!YM_CAMPAIGNS.includes(o.campaignId))throw Error('YM_FOREIGN_CAMPAIGN');if(seen.has(o.id))throw Error('YM_DUPLICATE_ORDER');seen.add(o.id);if(o.fake)continue;if(!['RUR','RUB'].includes(o.currency))throw Error('YM_CURRENCY');const created=dayOf(o.creationDate),delivered=o.deliveredAt||(o.status==='DELIVERED'?dayOf(o.statusUpdateDate):null),entries=[];
  for(const row of o.items){const code=codeOf(row.shopSku);if(!allowed.has(code))continue;if(!Number.isSafeInteger(row.count)||row.count<0)throw Error('YM_QUANTITY');const rejected=(row.details||[]).filter(d=>d.itemStatus==='REJECTED').reduce((n,d)=>n+(Number(d.itemCount)||0),0),units=Math.max(0,row.count-rejected),price=ymPrices(row);if(!units)continue;entries.push({code,units,price});
   if(days[created]&&!cancelled(o.status)){const v=item(created,code);v.orders+=units;if(price){v.orderSumCents+=Math.round(price.before*units);v.buyerSumCents+=Math.round(price.buyer*units);v.priceUnits+=units;}else v.priceMissing+=units;}
   if(days[delivered]){
    const v=item(delivered,code);
    if(!v.sales)v.salesCents=0;
    v.sales+=units;
    v.salesCents=price&&v.salesCents!=null?v.salesCents+Math.round(price.before*units):null;
   }
  }
  if(o.status==='RETURNED'&&!delivered)for(const d of Object.values(days))if(!d.issues.includes('Есть исторические возвраты без даты первоначальной доставки; строка выкупов содержит только подтверждённые даты'))d.issues.push('Есть исторические возвраты без даты первоначальной доставки; строка выкупов содержит только подтверждённые даты');
  if(!days[created]||!o.commissions.length||!entries.length)continue;const unique=[...new Set(o.items.filter(i=>i.count>0).map(i=>codeOf(i.shopSku)))];if(unique.length!==1){for(const code of new Set(entries.map(e=>e.code)))item(created,code).financeUnallocated=true;continue;}const code=unique[0],v=item(created,code),units=entries.reduce((n,e)=>n+e.units,0);let log=0,fee=0,hasFee=false;
  for(const c of o.commissions){if(!finite(c.actual))throw Error('YM_COMMISSION_AMOUNT');const cents=Math.round(c.actual*100);if(LOGISTICS.has(c.type))log+=cents;if(c.type==='FEE'){fee+=cents;hasFee=true;}if(c.type==='AUCTION_PROMOTION')v.boostSalesCents+=cents;}
  if(log!==0){v.logisticsCents+=log;v.logisticsUnits+=units;}if(hasFee&&entries.every(e=>e.price)){v.feeCents+=fee;v.feeBaseCents+=entries.reduce((n,e)=>n+e.price.before*e.units,0);}
 }
 for(const day of Object.values(days))for(const v of Object.values(day.items)){v.orderSum=v.orders>0&&v.priceUnits===v.orders&&v.priceMissing===0?v.orderSumCents/100:null;v.priceBefore=v.orderSum!=null?v.orderSum/v.orders:null;v.priceAfter=v.orderSum!=null?v.buyerSumCents/100/v.orders:null;v.discount=v.priceBefore>0?(v.priceBefore-v.priceAfter)/v.priceBefore*100:null;v.logistics=!v.financeUnallocated&&v.logisticsUnits>0&&v.logisticsCents>=0?v.logisticsCents/100/v.logisticsUnits:null;v.actualFeeRatio=!v.financeUnallocated&&v.feeBaseCents>0?v.feeCents/v.feeBaseCents*100:null;}
 return days;
}
export function ymRedemption(orders,code,from,to){let sales=0,returns=0;for(const o of orders){if(o.fake||o.creationDate<from||o.creationDate>to||!YM_CAMPAIGNS.includes(o.campaignId))continue;const n=o.items.filter(i=>codeOf(i.shopSku)===code).reduce((s,i)=>s+i.count,0);if(o.status==='DELIVERED'){const rejected=o.items.filter(i=>codeOf(i.shopSku)===code).flatMap(i=>i.details||[]).filter(d=>['REJECTED','RETURNED'].includes(d.itemStatus)).reduce((s,d)=>s+(Number(d.itemCount)||0),0);sales+=Math.max(0,n-rejected);returns+=rejected;}else if(o.status==='RETURNED'||['CANCELLED_IN_PROCESSING','CANCELLED_IN_DELIVERY'].includes(o.status))returns+=n;}return {sales,returns,percent:sales+returns>0?sales/(sales+returns)*100:null,from,to};}
export async function collectYmCatalogue(cfg,{fetcher=fetch,wait=pause,offerIds=[]}={}){
 verifyYmCampaigns(await request(cfg,'/v2/campaigns',null,{fetcher}),cfg);const items={},ids=[...new Set(offerIds.map(String))];
 for(const id of YM_CAMPAIGNS)for(let offset=0;offset<ids.length;offset+=200){const batch=ids.slice(offset,offset+200),data=await request(cfg,`/v2/campaigns/${id}/offers`,{offerIds:batch},{fetcher});if(!Array.isArray(data.result?.offers)||data.result.paging?.nextPageToken)throw Error('YM_CATALOGUE');for(const row of data.result.offers){if(!batch.includes(row.offerId))throw Error('YM_CATALOGUE_SKU');const code=codeOf(row.offerId);(items[code]||=[]).push({offerId:row.offerId,campaignId:id,price:row.campaignPrice||row.basicPrice,status:row.status,available:row.available});}await wait(300);}
 return {items,version:2,checkedAt:stamp(),clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,complete:true};
}
export function ymAvailability(items){
 if(items.some(x=>x.status==='PUBLISHED'))return 'sale';const off=new Set(['CHECKING','DISABLED_BY_PARTNER','REJECTED_BY_MARKET','DISABLED_AUTOMATICALLY','CREATING_CARD','NO_CARD','NO_STOCKS','ARCHIVED','READY_FOR_PUBLICATION']);return items.length&&items.every(x=>off.has(x.status))?'off':'unknown';
}
export function ymLogistics(days,code,from,to){
 let cents=0,count=0,missing=false;const quantities=new Map(),unresolved=new Set();
 for(const[d,row]of Object.entries(days)){if(d<from||d>to)continue;const x=row.items?.[code];if(!x?.fullLogistics)continue;
  cents+=x.logisticsCents;if(x.logisticsUnits>0)count++;
  if(Array.isArray(x.rows))for(const r of x.rows){const key=r.orderId+'|'+r.shopSku;quantities.set(key,Math.max(quantities.get(key)||0,Math.abs(Number(r.count)||0)));if(r.grossCents!==0)unresolved.add(key);}
  else{quantities.set(d,x.logisticsUnits||0);if(x.logisticsCents!==0&&!(x.logisticsUnits>0))missing=true;}
 }
 for(const key of unresolved)if(!(quantities.get(key)>0))missing=true;
 const units=[...quantities.values()].reduce((a,b)=>a+b,0);
 return {value:!missing&&units>0&&cents>=0?cents/100/units:null,units,days:count,from,to,basis:'Полная стоимость доставки до зачёта баллов Маркета, по датам оказания услуг; единицы заказа/SKU не дублируются',...(missing?{reason:'Есть начисления логистики без количества единиц'}:{})};
}
export async function refreshYandexRnp(pool,{fetcher=fetch,wait=pause,now=new Date()}={}){
 const today=historyDay(now),cfg=await read(pool,'ymCfg');if(!cfg?.apiKey)return;const sync=await read(pool,'ymRnpSync')||{},old=await read(pool,'ymOrderCache:v1');if(sync.nextAt && Date.now()<sync.nextAt && (sync.error || Date.now()-Date.parse(sync.checkedAt)<900000))return;
 if(!sync.stockAt||Date.now()-sync.stockAt>=1800000){
  try{
   verifyYmCampaigns(await request(cfg,'/v2/campaigns',null,{fetcher}),cfg);
   const {collectYandexStock}=await import('./direct-stock.mjs');
   const stock=await collectYandexStock(cfg,{fetcher});
   await save(pool,'ymLiveStock',{...stock,day:today,clientId:YM_CLIENT,capturedAt:stamp()});
   sync.stockAt=Date.now();
   delete sync.stockError;
  }catch{sync.stockError='YM_STOCK_UNAVAILABLE'}
 }
 if(!sync.transitAt||Date.now()-sync.transitAt>=1800000){
  try{
   const transit=await yandexTransitSnapshot(cfg,fetcher);
   if(transit.to || transit.from){
    await save(pool,'ymTransit:'+historyDay(new Date(transit.at)),{...transit,clientId:YM_CLIENT});
    sync.transitAt=Date.now();
    delete sync.transitError;
   }
  }catch{sync.transitError='YM_TRANSIT_UNAVAILABLE'}
 }
 const products=(await pool.query('select id,data from droprise_products')).rows.filter(p=>p.data.code&&!p.data.deletedAt);
 const codes=products.map(p=>p.data.code);
 let priceOrders=old?.orders??[];
 try{let collected=[];if(!old?.complete){for(let start=shiftYm(today,-41);start<=today;start=shiftYm(start,28)){const end=shiftYm(start,27)>today?today:shiftYm(start,27);collected.push(...(await collectYmOrders(cfg,start,end,{fetcher,wait})).orders);}}else collected=(await collectYmOrders(cfg,shiftYm(today,-29),today,{fetcher,wait,updates:true})).orders;
  if(old?.complete && (old.clientId!==YM_CLIENT || old.campaignIds?.length!==3 ||
    !YM_CAMPAIGNS.every(id=>old.campaignIds.includes(id))))throw Error('YM_HISTORY_SCOPE');
  if(old?.complete && sync.checkedAt && (!sync.reviewAt||Date.now()-sync.reviewAt>=1800000)){
   const start=shiftYm(today,-44)<old.coverageFrom?old.coverageFrom:shiftYm(today,-44);
   const end=shiftYm(today,-30);
   if(start<=end){
    try{
     const review=await collectYmOrders(cfg,start,end,{fetcher,wait});
     collected=[...review.orders,...collected];
     sync.reviewAt=Date.now();
     delete sync.reviewError;
    }catch{sync.reviewError='YM_REVIEW_FAILED'}
   }
  }
  const orders=mergeYmOrders(old?.orders||[],collected);
  await recoverYmDeliveries(pool,orders);
  const coverageFrom=old?.coverageFrom||shiftYm(today,-41);
  priceOrders=orders;
  const days=aggregateYmDays(orders,codes,shiftYm(today,-44)<coverageFrom?coverageFrom:shiftYm(today,-44),today);await save(pool,'ymOrderCache:v1',{complete:true,orders,coverageFrom,deliveryVersion:1,checkedAt:stamp(),clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS});
  for(const[day,value]of Object.entries(days)){
   const previous=await read(pool,'ymDay:'+day);
   if(isFrozenDay(day,today)&&previous?.complete)continue;
   for(const window of [7,28])value['forecast'+window]=shiftYm(day,-window)>=coverageFrom?Object.fromEntries(codes.map(code=>[code,ymRedemption(orders,code,shiftYm(day,-window),shiftYm(day,-1))])):{};await save(pool,'ymDay:'+day,{...value,checkedAt:stamp()});}
  sync.error=null;
  sync.checkedAt=stamp();
 }catch(e){sync.error=/^YM_[A-Z_0-9]+$/.test(e.message)?e.message:'YM_COLLECTION_FAILED'}
 const cat=await read(pool,'ymCatalogue');
 if(!cat?.complete||cat.version!==2||Date.now()-Date.parse(cat.checkedAt)>30*60000){
  try{
   const variants=priceOrders.flatMap(o=>o.items.map(i=>i.shopSku)).filter(sku=>codes.includes(codeOf(sku)));
   const catalogue=await collectYmCatalogue(cfg,{fetcher,wait,offerIds:[...codes,...variants]});
   if(!Object.keys(catalogue.items).length)throw Error('YM_EMPTY_CATALOGUE');
   await save(pool,'ymCatalogue',catalogue);
   await save(pool,'ymPrices:'+today,catalogue);
   delete sync.catalogueError;
  }catch(e){sync.catalogueError=/^YM_[A-Z_0-9]+$/.test(e.message)?e.message:'YM_CATALOGUE_FAILED'}
 }
 await save(pool,'ymRnpSync',{...sync,nextAt:Date.now()+15*60000});
}
const AD_REASON='Рекламные отчёты общего кабинета объединяют несколько ИП. Показы, клики и общие расходы не отнесены к Москвину; нули не подставляются.';

export function yandexRoi({product,item,cost,logistics,day,today}){
 const inputs={...product,priceYm:item?.priceBefore,sppYm:item?.discount,cost:cost?.average,commissionYm:product.commissionYm,ymLogisticsMode:'manual',logisticsManualYm:logistics?.value},missing=[];
 if(day<'2026-12-01'||day>today)return {roi:null,missing:['ROI прогноз рассчитывается с 1 декабря']};
 for(const[key,label]of [['priceYm','цена за день'],['sppYm','скидка МП за день'],['cost','себестоимость за день'],['commissionYm','комиссия'],['drrYm','ДРР: общий рекламный отчёт не разделён по ИП'],['acquiringYm','эквайринг'],['taxRateYm','налог'],['logisticsManualYm','логистика предшествующих 14 дней']])if(!finite(inputs[key]))missing.push('Нет данных: '+label);
 const result=yandexEconomics(inputs);if(!missing.length&&!result.valid)missing.push('Проверьте параметры калькулятора ЯМ');return {roi:missing.length?null:result.roi,profit:missing.length?null:result.profit,estimated:true,missing,inputs:Object.fromEntries(['priceYm','sppYm','cost','commissionYm','drrYm','acquiringYm','taxRateYm','logisticsManualYm'].map(k=>[k,inputs[k]])),logistics};
}
export async function loadYandexRnp(pool,from,to,window=7){
 const today=historyDay(),rows=(await pool.query("select key,value from droprise_settings where key like 'ymLogisticsDay:%' or key like 'ymDay:%' or key like 'directYmStock:%' or key like 'ymTransit:%' or key like 'inventoryCost:%' or key in ('ymOrderCache:v1','ymRnpSync','ymLiveStock','ymCatalogue','unitConst','marketAvailability','ymLogisticsSync')")).rows,values=Object.fromEntries(rows.map(x=>[x.key,x.value])),days={},allDays=overlayYandexLogistics(Object.fromEntries(rows.filter(x=>x.key.startsWith('ymDay:')).map(x=>[x.key.slice(6),x.value])),Object.fromEntries(rows.filter(x=>x.key.startsWith('ymLogisticsDay:')).map(x=>[x.key.slice(15),x.value])));
 const products=(await pool.query("select id,data from droprise_products where coalesce(data->>'deletedAt','')=''")).rows;const audit=(await pool.query("select id,created_at,table_name,row_key,old_value from app_private.audit where (table_name='droprise_products' or (table_name='droprise_settings' and row_key='unitConst')) and created_at >= '2026-12-01T21:00:00Z' order by created_at,id")).rows;
 reconcileYmOrders(values["ymOrderCache:v1"],allDays,from,to);
 for(let day=from;day<=to&&day<=today;day=shiftYm(day,1)){const row=allDays[day];if(!row)continue;const {forecast7,forecast28,...base}=row;const stock=values['directYmStock:'+day]??(day===today&&values.ymLiveStock?.day===day?values.ymLiveStock:null);days[day]={...base,stock:stock?.clientId&&stock.clientId!==YM_CLIENT?null:stock,forecast:row['forecast'+window]||{},advertisingReason:AD_REASON,roi:{}};if(day>='2026-12-01')for(const p of products){const old=audit.find(a=>a.table_name==='droprise_products'&&a.row_key===p.id&&Date.parse(a.created_at)>=Date.parse(day+'T21:00:00Z')),product=old?old.old_value?.data:p.data;if(!product||product.deletedAt)continue;const oldUnit=audit.find(a=>a.table_name==='droprise_settings'&&a.row_key==='unitConst'&&Date.parse(a.created_at)>=Date.parse(day+'T21:00:00Z')),unit=(oldUnit?oldUnit.old_value?.value:values.unitConst)||{},c=values['inventoryCost:'+day];days[day].roi[p.data.code]=yandexRoi({product:{...product,acquiringYm:product.acquiringYm??'1.6',taxRateYm:product.taxRateYm??unit.tax??'8'},item:row.items?.[p.data.code],cost:c?.version===2&&(day<'2026-12-01'||c.direct)?c.items?.[p.data.code]:null,logistics:ymLogistics(allDays,p.data.code,shiftYm(day,-14),shiftYm(day,-1)),day,today});}}
 await addYmRealization(pool,from,to,days,{countsOnly:true});
 const discovered=values.marketAvailability?.ym,fullCatalogue=discovered?.clientId===YM_CLIENT&&!discovered.error&&discovered.catalogueVersion===1&&Date.parse(discovered.checkedAt)>=Date.parse(values.ymCatalogue?.checkedAt||'1970-01-01')?{checkedAt:discovered.checkedAt,items:discovered.items}:null;
 const transitDays={};
 for(const [key,value] of Object.entries(values)){
  if(!key.startsWith('ymTransit:') || value?.clientId!==YM_CLIENT)continue;
  const day=key.slice(10);
  if(day>=from && day<=to)transitDays[day]=value;
 }
 return {days,transitDays,sync:{...(values.ymRnpSync||{}),logistics:values.ymLogisticsSync||{}},campaignIds:YM_CAMPAIGNS,clientId:YM_CLIENT,catalogue:fullCatalogue||(values.ymCatalogue?{checkedAt:values.ymCatalogue.checkedAt,items:Object.fromEntries(Object.entries(values.ymCatalogue.items||{}).map(([code,items])=>[code,{state:ymAvailability(items),reason:'Статус каталога магазинов Москвина; доступный остаток в течение дня не восстанавливается',variants:items.length}]))}:null)};
}
export async function loadYandexCalculatorContext(pool,code,{today=historyDay()}={}){
 const product=(await pool.query("select 1 from droprise_products where data->>'code'=$1 and coalesce(data->>'deletedAt','')=''",[code])).rows.length;if(!product)return {from:shiftYm(today,-14),to:shiftYm(today,-1),price:{value:null},commission:{value:null},cost:{value:null},spp:{value:null},drr:{value:null,reason:AD_REASON},logistics:{value:null}};
 const rows=(await pool.query("select key,value from droprise_settings where key like 'ymLogisticsDay:%' or key like 'ymDay:%' or key like 'inventoryCost:%' or key in ('ymCatalogue','unitConst')")).rows,values=Object.fromEntries(rows.map(x=>[x.key,x.value])),days=overlayYandexLogistics(Object.fromEntries(rows.filter(x=>x.key.startsWith('ymDay:')).map(x=>[x.key.slice(6),x.value])),Object.fromEntries(rows.filter(x=>x.key.startsWith('ymLogisticsDay:')).map(x=>[x.key.slice(15),x.value]))),from=shiftYm(today,-14),to=shiftYm(today,-1);let price={value:null},commission={value:null,source:'Полный тариф FBY запрашивается отдельно через tariffs/calculate; фактическое FEE не подставляется как тариф'};
 for(const day of Object.keys(days).filter(d=>d<=today).sort().reverse()){const item=days[day].items?.[code];if(price.value==null&&item?.priceBefore>0)price={value:item.priceBefore,day,source:'Заказы ЯМ Москвина'};}
 if(price.value==null){const prices=(values.ymCatalogue?.items?.[code]||[]).map(x=>x.price).filter(p=>['RUR','RUB'].includes(p?.currencyId)&&Number(p.value)>0).map(p=>Number(p.value));if(prices.length&&new Set(prices).size===1)price={value:prices[0],day:historyDay(new Date(values.ymCatalogue.checkedAt)),source:'Текущий каталог ЯМ Москвина'};}
 let before=0,after=0,count=0;for(const[day,row]of Object.entries(days))if(day>=from&&day<=to){const p=row.items?.[code];if(p?.priceBefore>0&&p.priceUnits===p.orders){before+=p.orderSumCents;after+=p.buyerSumCents;count++;}}
 const costKey=Object.keys(values).filter(k=>k.startsWith('inventoryCost:')&&k.slice(14)<=today&&values[k]?.version===2&&(k<'inventoryCost:2026-12-01'||values[k]?.direct)&&values[k]?.items?.[code]?.average!=null).sort().at(-1),c=values[costKey]?.items?.[code];
 return {from,to,price,commission,cost:{value:c?.average??null,day:costKey?.slice(14),uncertain:c?.uncertain!==false},spp:{value:before>0?(before-after)/before*100:null,days:count},drr:{value:null,reason:AD_REASON},logistics:ymLogistics(days,code,from,to)};
}
export function startYandexRnp(pool){let running=false;const tick=async()=>{if(running)return;running=true;let c;try{c=await pool.connect();if(!(await c.query('select pg_try_advisory_lock(74380932) locked')).rows[0].locked)return;await refreshYandexRnp(pool);await refreshYandexLogistics(pool);await refreshRealization(pool);
 const retry=await read(pool,'ymBackfillRetry');
 if(!(retry?.nextAt>Date.now()))try{await extendYmOrders(pool)}catch(e){
  await save(pool,'ymBackfillRetry',{nextAt:Date.now()+900000,error:/^YM_[A-Z_0-9]+$/.test(e.message)?e.message:'YM_BACKFILL_FAILED'});
 }}catch{console.error('yandex_rnp_failed');}finally{if(c){await c.query('select pg_advisory_unlock(74380932)').catch(()=>{});c.release();}running=false;}};void tick();const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);}

// Поздние отмены меняют заказы, но не закрытые снимки логистики и прогнозов.
export function reconcileYmOrders(cache,days,from,to) {
 if(!cache?.complete || cache.clientId!==YM_CLIENT || !Array.isArray(cache.campaignIds) ||
    cache.campaignIds.length!==YM_CAMPAIGNS.length || !YM_CAMPAIGNS.every(id=>cache.campaignIds.includes(id)) ||
    !Array.isArray(cache.orders) || !cache.orders.length || !cache.coverageFrom || !Number.isFinite(Date.parse(cache.checkedAt))) return;
 const codes=[...new Set([...Object.values(days).flatMap(d=>Object.keys(d.items??{})),...cache.orders.flatMap(o=>o.items.map(i=>codeOf(i.shopSku)))].filter(Boolean))];
 const rebuilt=aggregateYmDays(cache.orders,codes,from,to);
 for(const [day,row] of Object.entries(days)){
   if(!rebuilt[day] || day<cache.coverageFrom || day>historyDay(new Date(cache.checkedAt)) ||
      !row?.complete || !row.items || row.dateBasis!=='order-created' || Date.parse(row.checkedAt)>Date.parse(cache.checkedAt) && !row.historyImport)continue;
   for(const [code,fresh] of Object.entries(rebuilt[day].items)){
     if((fresh.orders||fresh.sales) && !Object.hasOwn(row.items,code))row.items[code]={sales:0,salesCents:0};
   }
   for(const [code,item] of Object.entries(row.items)){
     const fresh=rebuilt[day].items[code];
     if(cache.deliveryVersion===1){
       item.sales=fresh?.sales??0;
       item.salesCents=fresh?.salesCents??(item.sales?null:0);
     }
     for(const key of ['orders','orderSumCents','buyerSumCents','priceUnits','priceMissing'])item[key]=fresh?.[key]??0;
     for(const key of ['orderSum','priceBefore','priceAfter','discount'])item[key]=fresh?.[key]??null;
   }
   row.ordersCheckedAt=cache.checkedAt;
 }
}

// Первый заказ по договору Москвина — 08.09.2026. Сохраняем месяц целиком.
export const YM_HISTORY_START='2026-09-01';
export async function extendYmOrders(pool,{fetcher=fetch,wait=pause,now=new Date()}={}){
 const old=await read(pool,'ymOrderCache:v1');
 if(!old?.complete || !old.coverageFrom || old.coverageFrom<=YM_HISTORY_START)return;
 if(old.clientId!==YM_CLIENT || old.campaignIds?.length!==3 ||
    !YM_CAMPAIGNS.every(id=>old.campaignIds.includes(id)))throw Error('YM_HISTORY_SCOPE');
 const cfg=await read(pool,'ymCfg');
 const from=[YM_HISTORY_START,shiftYm(old.coverageFrom,-28)].sort().pop();
 const to=shiftYm(old.coverageFrom,-1);
 const incoming=(await collectYmOrders(cfg,from,to,{fetcher,wait})).orders;
 const orders=mergeYmOrders(old.orders,incoming);
 await recoverYmDeliveries(pool,orders);
 const codes=[...new Set(orders.flatMap(o=>o.items.map(i=>codeOf(i.shopSku))).filter(Boolean))];
 const days=aggregateYmDays(orders,codes,from,to);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const current=await read(client,'ymCfg');
  if(Number(current.businessId)!==Number(cfg.businessId))throw Error('YM_HISTORY_SCOPE');
  for(const [day,row] of Object.entries(days)){
   const previous=await read(client,'ymDay:'+day);
   if(previous?.complete)continue;
   for(const w of [7,28])if(shiftYm(day,-w)>=from)
    row['forecast'+w]=Object.fromEntries(codes.map(code=>[code,ymRedemption(orders,code,shiftYm(day,-w),shiftYm(day,-1))]));
   await save(client,'ymDay:'+day,{...row,historyImport:true,checkedAt:now.toISOString()});
  }
  await save(client,'ymOrderCache:v1',{...old,orders,coverageFrom:from,historyCheckedAt:now.toISOString()});
  await client.query('COMMIT');
  return {from,to,added:orders.length-old.orders.length};
 }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
}

// Возврат меняет statusUpdateDate. Первичную доставку берём из строки продажи этого заказа.
export function attachYmDeliveryDates(orders,rows){
 const index=new Map(orders.filter(o=>o.status==='RETURNED'&&!o.deliveredAt)
   .map(o=>[o.campaignId+'/'+o.id,o]));
 const dates=new Map();
 for(const {campaign,day,operations} of rows){
  for(const key of Object.keys(operations??{})){
   const [kind,id]= (key.startsWith('[')?JSON.parse(key)[0]:key).split('/');
   const order=index.get(campaign+'/'+id);
   if(kind!=='sold'||!order||day<order.creationDate.slice(0,10))continue;
   if(!dates.has(order))dates.set(order,new Set());
   dates.get(order).add(day);
  }
 }
 for(const [order,set] of dates)if(set.size===1)order.deliveredAt=[...set][0];
}
export async function recoverYmDeliveries(pool,orders){
 if(!orders.some(o=>o.status==='RETURNED'&&!o.deliveredAt))return;
 const {rows}=await pool.query(`select split_part(stream,'-',2) campaign,day::text,operations
   from app_private.finance_days where stream=any($1::text[]) and issue is null and checked_at is not null`,
   [YM_CAMPAIGNS.map(id=>'droprise/ym/'+YM_CLIENT+'/realization-'+id)]);
 attachYmDeliveryDates(orders,rows);
}
