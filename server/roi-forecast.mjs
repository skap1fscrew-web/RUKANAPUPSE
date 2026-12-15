import {logisticsPerSale} from './logistics-history.mjs';
import {ozonEconomics} from '../src/lib/ozonEconomics.js';
import {collectPrices} from './price-history.mjs';
import {recalculateFinance} from './finance-history.mjs';
import {historyDay,isFrozenDay} from './history-policy.mjs';
import {isDeepStrictEqual} from 'node:util';
export const ROI_START='2026-12-01';
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const number=v=>v==null||String(v).trim()===''?null:Number(String(v).replace(/\s/g,'').replace(',','.'));
const finite=v=>v!=null&&Number.isFinite(v);
const fields=['commissionOz','acquiringOz','taxRateOz','brandPromotionOz','starsOz','packagingOz'];
const cleanProduct=p=>Object.fromEntries(['id','code','deletedAt',...fields].map(k=>[k,p[k]]));

// Первый последующий аудит содержит состояние ровно перед границей дня.
export function parametersAtDay(products,settings,audit,day){
 const cutoff=day+'T21:00:00.000Z',first=new Map();
 for(const row of [...audit].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||Number(a.id)-Number(b.id))){
  if(Date.parse(row.created_at)<Date.parse(cutoff))continue;
  const key=row.kind+':'+row.row_key;if(!first.has(key))first.set(key,row.old_value);
 }
 const items={};
 for(const row of products){const p=first.has('product:'+row.id)?first.get('product:'+row.id)?.data:row.data;if(!p?.code||p.deletedAt)continue;const code=String(p.code);if(items[code]){items[code]={code,error:'Несколько карточек с одним кодом'};continue;}items[code]=cleanProduct(p);}
 const config=key=>first.has('setting:'+key)?first.get('setting:'+key)?.value:settings[key];
 return {items,tax:config('unitConst')?.tax??'8',accountId:config('ozCfg')?.clientId};
}
function tariff(items,code){
 const offers=(items||[]).filter(x=>String(x.offer_id||'').split('_')[0]===code);
 if(!offers.length)return {value:null};
 const values=offers.map(x=>number(x.commissions?.sales_percent_fbo));
 if(values.some(x=>!finite(x)||x<0||x>100))return {value:null};
 const rates=[...new Set(values)];return rates.length===1?{value:rates[0]}:{value:null,error:'У вариантов разные комиссии FBO'};
}
export function forecastDay({day,today,params,orders={},advertising={},cost,logistics=[],buyer,price,fallback}){
 if(day<ROI_START||day>today)return null;
 const from=shift(day,-14),to=shift(day,-1),items={};
 const accountId=params.accountId,prices=String(price?.account_id)===String(accountId)&&accountId!=null?price:null;
 const buyerValid=accountId!=null&&String(buyer?.accountId)===String(accountId);
 for(const [code,p] of Object.entries(params.items)){
  const missing=[],sources={parameters:{day,source:'Настройки калькулятора на дату по журналу изменений'}};
  if(p.error)missing.push(p.error);
  const order=orders.dailyProducts?.[day]?.[code],units=number(order?.orders),sum=number(order?.orderSum);
  let priceBefore=units>0&&sum>0?sum/units:null;
  sources.price={day,source:'Сумма заказов / количество'};
  if(priceBefore==null&&prices){const values=prices.payload.items.filter(x=>String(x.offer_id||'').split('_')[0]===code&&x.price?.currency_code==='RUB').map(x=>number(x.price.marketing_seller_price)>0?number(x.price.marketing_seller_price):number(x.price.price)).filter(x=>x>0);if(values.length&&new Set(values).size===1){priceBefore=values[0];sources.price={day,source:'Вечерний снимок Ozon',capturedAt:prices.captured_at};}}
  if(!(priceBefore>0))missing.push('Нет однозначной цены до СПП за день');
  const b=buyerValid?buyer.items?.[code]:null;
  const after=b?.complete&&b.units===units&&units>0&&number(b.sumCents)>=0&&b.sumCents!=null?number(b.sumCents)/100/units:null;
  const spp=priceBefore>0&&after!=null?(priceBefore-after)/priceBefore*100:null;
  if(!finite(spp)||spp<0||spp>100)missing.push('Нет полной скидки МП за день с совпадающим количеством заказов');
  sources.spp={day,units:units??null,buyerUnits:b?.units??null};
  const spend=advertising.dayMeta?.[day]?.complete?number(advertising.dailyProducts?.[day]?.[code]??0):null;
  const drr=spend>=0&&spend!=null&&sum>0?spend/sum*100:null;
  if(!finite(drr))missing.push('Нет готовых расходов рекламы и суммы заказов за день');
  sources.drr={day,spend,orderSum:sum};
  const c=cost?.version===2&&(day<'2026-12-01'||cost.direct)?cost.items?.[code]:null;
  const costValue=number(c?.average);
  if(!(costValue>0))missing.push(c?.reason||'Нет положительной себестоимости за день');
  sources.cost={day,uncertain:cost?.uncertain!==false||c?.uncertain!==false};
  let expenseCents=0,logisticsUnits=0,logisticsDays=0;
  for(const row of logistics){const x=logisticsPerSale(row.payload?.items?.[code]);if(row.day>=from&&row.day<=to&&x){expenseCents+=x.expenseCents;logisticsUnits+=x.netSoldUnits;logisticsDays++;}}
  const log=logisticsUnits>0&&expenseCents>=0?expenseCents/100/logisticsUnits:null;
  if(log==null)missing.push('Нет итоговой логистики за предыдущие 14 дней');
  sources.logistics={from,to,days:logisticsDays,units:logisticsUnits,expenseCents};
  let commission=prices?tariff(prices.payload.items,code):{value:null};
  sources.commission={day,source:'Вечерний тариф FBO Ozon',capturedAt:prices?.captured_at};
  if(commission.value==null&&!commission.error&&number(p.commissionOz)!=null){commission={value:number(p.commissionOz)};sources.commission={day,source:'Сохранённая комиссия калькулятора на дату'};}
  if(commission.value==null&&!commission.error&&day===ROI_START&&String(fallback?.accountId)===String(accountId)&&accountId!=null){commission=tariff(fallback.items,code);sources.commission={day,source:'Текущая комиссия вместо отсутствующей исторической — согласовано для 01.12',capturedAt:fallback.capturedAt,estimated:true};}
  if(!finite(commission.value))missing.push(commission.error||'Нет комиссии FBO на дату');
  const input={priceOz:priceBefore,cost:costValue,sppOz:spp,drrOz:drr,commissionOz:commission.value,ozLogisticsMode:'manual',logisticsManualOz:log,acquiringOz:number(p.acquiringOz)??1,taxRateOz:number(p.taxRateOz??params.tax)??0,brandPromotionOz:number(p.brandPromotionOz)??0,starsOz:number(p.starsOz)??0,packagingOz:number(p.packagingOz)??0};
  const calculation=ozonEconomics(input);
  if(!missing.length&&(!calculation.valid||!finite(calculation.roi)))missing.push('Некорректные параметры калькулятора');
  items[code]={roi:missing.length?null:calculation.roi,profit:missing.length?null:calculation.profit,inputs:input,sources,missing,estimated:!!sources.commission.estimated,uncertain:true};
 }
 return {version:1,day,from,to,accountId,items};
}

export async function loadForecastInputs(pool,project,from,to){
 if(!['melori','droprise'].includes(project))throw Error('Некорректный проект');
 const table=project==='melori'?'settings':'droprise_settings',productTable=project==='melori'?'products':'droprise_products';
 const [products,settings,audit,logistics,buyers,prices]=await Promise.all([
  pool.query(`select id,data from ${productTable}`),
  pool.query(`select key,value from ${table} where key in ('ozCfg','unitConst','ozSum','ozAd','ozRoiTariffFallback:2026-12-01') or key between $1 and $2 or key between $3 and $4`,['inventoryCost:'+from,'inventoryCost:'+to,'ozRoiDay:'+from,'ozRoiDay:'+to]),
  pool.query("select id,created_at,row_key,case when table_name=$1 then 'product' else 'setting' end as kind,old_value from app_private.audit where created_at >= $3::timestamptz and (table_name=$1 or (table_name=$2 and row_key in ('unitConst','ozCfg'))) order by created_at,id",[productTable,table,from+'T21:00:00Z']),
  pool.query(`select accrual_day::text as day,payload-'accruals' as payload from app_private.ozon_logistics_days
     where project=$1 and accrual_day between $2 and $3 and payload->>'accountId'=(select value->>'clientId' from ${table} where key='ozCfg')`,[project,shift(from,-14),shift(to,-1)]),
  pool.query('select key,payload from app_private.ozon_buyer_price_cache where project=$1 and key between $2 and $3',[project,'ozBuyerDay:'+from,'ozBuyerDay:'+to]),
  pool.query('select snapshot_day::text as day,account_id,captured_at,payload from app_private.price_snapshots where project=$1 and snapshot_day between $2 and $3',[project,from,to]),
 ]);
 return {products:products.rows,settings:Object.fromEntries(settings.rows.map(x=>[x.key,x.value])),audit:audit.rows,logistics:logistics.rows,buyers:Object.fromEntries(buyers.rows.map(x=>[x.key.slice(11),x.payload])),prices:Object.fromEntries(prices.rows.map(x=>[x.day,x]))};
}
export async function refreshForecasts(pool,project,{now=new Date(),fetcher=fetch,affected=new Set()}={}){
 const today=historyDay(now),from=[...affected,[ROI_START,shift(today,-7)].sort().at(-1)].sort()[0],table=project==='melori'?'settings':'droprise_settings';
 if(today<ROI_START)return;
 const data=await loadForecastInputs(pool,project,from,today);let fallback=data.settings['ozRoiTariffFallback:'+ROI_START];
 // Единственное согласованное исключение: стартовая дата 01.12, текущий тариф получен 02.12.
 if(!fallback&&today==='2026-12-02'&&data.settings.ozCfg?.apiKey){try{
  const prices=await collectPrices(data.settings.ozCfg,{fetcher});
  fallback={accountId:String(data.settings.ozCfg.clientId),capturedAt:now.toISOString(),items:prices.items.map(x=>({offer_id:x.offer_id,commissions:x.commissions}))};
  await pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict do nothing`,['ozRoiTariffFallback:'+ROI_START,JSON.stringify(fallback)]);
 }catch{/* Недоступный тариф оставляет явный пропуск, повтор через следующий проход. */}}
 for(let day=from;day<=today;day=shift(day,1)){
  const previous=data.settings['ozRoiDay:'+day];if(isFrozenDay(day,today)&&!affected.has(day))continue;
  const value=JSON.parse(JSON.stringify(forecastDay({day,today,params:parametersAtDay(data.products,data.settings,data.audit,day),orders:data.settings.ozSum,advertising:data.settings.ozAd,cost:data.settings['inventoryCost:'+day],logistics:data.logistics,buyer:data.buyers[day],price:data.prices[day],fallback})));
  const {calculatedAt,...stablePrevious}=previous||{};
  if(isDeepStrictEqual(stablePrevious,value))continue;
  await pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,['ozRoiDay:'+day,JSON.stringify({...value,calculatedAt:now.toISOString()})]);
 }
}
export function startRoiForecasts(pool,{enabled=true,logger=console}={}){
 if(!enabled)return()=>{};let running=false;
 const tick=async()=>{if(running)return;running=true;let client;try{client=await pool.connect();if(!(await client.query('select pg_try_advisory_lock(74380921) as locked')).rows[0].locked)return;try{for(const project of ['droprise','melori'])await recalculateFinance(pool,project,'ozon',historyDay(),affected=>refreshForecasts(pool,project,{affected}));}finally{await client.query('select pg_advisory_unlock(74380921)');}}catch{logger.error('roi_forecast_failed');}finally{client?.release();running=false;}};
 void tick();const timer=setInterval(()=>void tick(),300000);timer.unref();return()=>clearInterval(timer);
}
