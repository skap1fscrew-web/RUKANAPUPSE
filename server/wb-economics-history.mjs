import {isDeepStrictEqual} from 'node:util';
import {wbEconomics,wbOrderMetric} from '../src/lib/wbEconomics.js';
import {historyDay,isFrozenDay} from './history-policy.mjs';
import {createWbFbsCommissionLoader} from './wb-fbs-commission.mjs';
const wbFbsCommission = createWbFbsCommissionLoader();
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const number=v=>v==null||String(v).trim()===''?null:Number(String(v).replace(/\s/g,'').replace(',','.'));
const tableFor=project=>project==='melori'?'settings':'droprise_settings';
export function wbParametersAtDay(products,settings,audit,day){
 const first=new Map(),cutoff=Date.parse(day+'T21:00:00Z');for(const row of [...audit].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||Number(a.id)-Number(b.id))){if(Date.parse(row.created_at)<cutoff)continue;const key=row.kind+':'+row.row_key;if(!first.has(key))first.set(key,row.old_value);}
 const config=key=>first.has('setting:'+key)?first.get('setting:'+key)?.value:settings[key];const unit=config('unitConst')||{},subjects=config('subjects')||[];
 return products.map(row=>{const p=first.has('product:'+row.id)?first.get('product:'+row.id)?.data:row.data;if(!p||p.deletedAt)return null;return{...p,wb:p.wb||row.data.wb,commission:subjects.find(s=>s.name===p.subject)?.commission??null,acquiring:unit.acqWb??'2.5',taxRate:unit.tax??'8',whCoeff:unit.whCoeffWb??'170'};}).filter(Boolean);
}
export function wbLogisticsAverage(finance,nm,from,to){let cents=0,units=0,days=0;for(const[day,row]of Object.entries(finance)){if(day<from||day>to||!row.complete)continue;const item=row.items?.[nm];if(item?.units>0&&Number.isFinite(item.expenseCents)){cents+=item.expenseCents;units+=item.units;days++;}}return{value:units>0&&cents>=0?cents/100/units:null,expenseCents:cents,units,days,from,to};}
export function wbForecastDay({day,today,products,settings,finance,cost,priceSnapshot}){
 if(day<'2026-12-01'||day>today)return null;const from=shift(day,-14),to=shift(day,-1),items={};
 for(const p of products){if(!p.code||!p.wb)continue;const metric=wbOrderMetric(settings.wbOrdSum||{},p.wb,p.code,day),missing=[];let price=metric.before;
  if(price==null){const prices=(priceSnapshot?.payload?.items||[]).filter(x=>String(x.nmID)===String(p.wb)).flatMap(x=>(x.sizes||[]).map(s=>number(s.discountedPrice))).filter(v=>v>0);if(prices.length&&new Set(prices).size===1)price=prices[0];}
  const c=cost?.version===2&&(day<'2026-12-01'||cost.direct)?cost.items?.[p.code]:null,logistics=wbLogisticsAverage(finance,p.wb,from,to),commission=number(finance[day]?.items?.[p.wb]?.commission??p.commission),spend=settings.wbAdMeta?.[day]?number(settings.wbAdSpend?.[p.wb+':'+day]??0):null,drr=spend!=null&&spend>=0&&metric.sum>0?spend/metric.sum*100:null;
  const inputs={...p,price,cost:number(c?.average),spp:metric.discount,drr,commission,wbLogisticsMode:'manual',logisticsManualWb:logistics.value};
  if(!(price>0))missing.push('Нет цены WB за день');if(inputs.cost==null)missing.push('Нет себестоимости за день');if(metric.discount==null)missing.push('Нет полной цены покупателя WB с совпадающим числом заказов');if(drr==null)missing.push('Нет расходов рекламы и суммы заказов за день');if(commission==null)missing.push('Нет комиссии WB на дату');if(logistics.value==null)missing.push('Нет начислений логистики WB за предшествующие 14 дней');
  const calc=wbEconomics(inputs);if(!missing.length&&!calc.valid)missing.push('Некорректные параметры калькулятора WB');
  items[p.code]={roi:missing.length?null:calc.roi,profit:missing.length?null:calc.profit,estimated:true,missing,inputs:Object.fromEntries(['price','cost','spp','drr','commission','acquiring','taxRate','logisticsManualWb'].map(key=>[key,inputs[key]])),logistics,source:'WB Finance daily + Statistics Orders + реклама WB; параметры на дату по журналу',costUncertain:c?.uncertain!==false};
 }return{day,from,to,items,calculatedAt:new Date().toISOString()};
}
export async function refreshWbRoi(pool,project,{today=historyDay(),affected=new Set()}={}){
 const table=tableFor(project),productTable=project==='melori'?'products':'droprise_products';const rows=(await pool.query(`select key,value from ${table} where key in ('wbOrdSum','wbAdSpend','wbAdMeta','subjects','unitConst') or key like 'wbFinanceDay:%' or key like 'inventoryCost:%' or key like 'wbRoiDay:%'`)).rows,values=Object.fromEntries(rows.map(x=>[x.key,x.value])),finance=Object.fromEntries(rows.filter(x=>x.key.startsWith('wbFinanceDay:')).map(x=>[x.key.slice(13),x.value]));
 const products=(await pool.query(`select id,data from ${productTable}`)).rows,audit=(await pool.query("select id,created_at,row_key,case when table_name=$1 then 'product' else 'setting' end as kind,old_value from app_private.audit where created_at >= '2026-12-01T21:00:00Z' and (table_name=$1 or (table_name=$2 and row_key in ('unitConst','subjects'))) order by created_at,id",[productTable,table])).rows;
 const snapshots=(await pool.query('select snapshot_day::text,payload from app_private.wb_price_snapshots where project=$1 and snapshot_day >= $2',[project,'2026-12-01'])).rows;
 for(let day='2026-12-01';day<=today;day=shift(day,1)){const old=values['wbRoiDay:'+day];if(!affected.has(day)&&isFrozenDay(day,today)&&old&&Object.values(old.items||{}).every(x=>x.roi!=null))continue;const payload=wbForecastDay({day,today,products:wbParametersAtDay(products,values,audit,day),settings:values,finance,cost:values['inventoryCost:'+day],priceSnapshot:snapshots.find(x=>x.snapshot_day===day)});if(old&&isDeepStrictEqual({...old,calculatedAt:null},{...payload,calculatedAt:null}))continue;await pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,['wbRoiDay:'+day,JSON.stringify(payload)]);}
}
export async function loadWbCalculatorContext(pool,project,code,{today=historyDay(),loadFbsCommission=wbFbsCommission,commissionOnly=false}={}){
 const table=tableFor(project),productTable=project==='melori'?'products':'droprise_products',from=shift(today,-14),to=shift(today,-1),product=(await pool.query(`select data from ${productTable} where data->>'code'=$1 and coalesce(data->>'deletedAt','')='' limit 1`,[code])).rows[0]?.data;
 if(commissionOnly&&project==='droprise'){
  const commission=product?await loadFbsCommission(pool,product):{value:null,reason:'Товар не найден'};
  return{commission};
 }
 if(!product)return{from,to,price:{value:null},cost:{value:null},spp:{value:null},drr:{value:null},logistics:{value:null},commission:{value:null,reason:'Товар не найден'}};
 const values=Object.fromEntries((await pool.query(`select key,value from ${table} where key in ('wbOrdSum','wbAdSpend','wbAdMeta','wbOrdersMeta') or key like 'wbFinanceDay:%' or key like 'inventoryCost:%'`)).rows.map(x=>[x.key,x.value])),finance=Object.fromEntries(Object.entries(values).filter(([key])=>key.startsWith('wbFinanceDay:')).map(([key,value])=>[key.slice(13),value]));
 const candidates=Object.keys(values.wbOrdSum||{}).map(key=>key.match(/:(\d{4}-\d{2}-\d{2}):n$/)?.[1]).filter(day=>day&&day<=today).sort().reverse();let price={value:null};for(const day of candidates){const metric=wbOrderMetric(values.wbOrdSum,product.wb,code,day);if(metric.before>0){price={value:metric.before,day,source:'Заказы WB'};break;}}
 const snapshot=(await pool.query('select snapshot_day::text,payload,captured_at from app_private.wb_price_snapshots where project=$1 and snapshot_day<=$2 order by snapshot_day desc limit 1',[project,today])).rows[0];if(snapshot&&(!price.day||snapshot.snapshot_day>price.day)){const prices=(snapshot.payload.items||[]).filter(x=>String(x.nmID)===String(product.wb)).flatMap(x=>(x.sizes||[]).map(s=>number(s.discountedPrice))).filter(v=>v>0);if(prices.length)price={value:new Set(prices).size===1?prices[0]:null,day:snapshot.snapshot_day,source:'Вечерний снимок WB'};}
 let seller=0,buyer=0,sppDays=0,spend=0,sum=0,adDays=0;for(let day=from;day<=to;day=shift(day,1)){const metric=wbOrderMetric(values.wbOrdSum||{},product.wb,code,day);if(metric.discount!=null&&metric.units>0){seller+=metric.sum;buyer+=metric.buyer;sppDays++;}if(values.wbAdMeta?.[day]&&values.wbOrdersMeta?.[day]){spend+=Number(values.wbAdSpend?.[product.wb+':'+day]||0);sum+=Number(metric.sum||0);adDays++;}}
 const costKey=Object.keys(values).filter(key=>key.startsWith('inventoryCost:')&&key.slice(14)<=today&&values[key]?.version===2&&(key<'inventoryCost:2026-12-01'||values[key]?.direct)&&values[key]?.items?.[code]?.average!=null).sort().at(-1),costItem=values[costKey]?.items?.[code];
 const commissionDay=Object.keys(finance).filter(day=>day<=today&&finance[day].items?.[product.wb]?.commission!=null).sort().at(-1);
 const commission=project==='droprise'
  ? await loadFbsCommission(pool,product)
  : {value:commissionDay?finance[commissionDay].items[product.wb].commission:null,day:commissionDay};
 return{from,to,price,cost:{value:costItem?.average??null,day:costKey?.slice(14),uncertain:costItem?.uncertain!==false},spp:{value:seller>0?(seller-buyer)/seller*100:null,days:sppDays},drr:{value:sum>0?spend/sum*100:null,days:adDays},logistics:wbLogisticsAverage(finance,product.wb,from,to),commission};
}

export {wbOrderMetric};
