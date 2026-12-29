import {ozonEconomics} from '../src/lib/ozonEconomics.js';
import {wbEconomics} from '../src/lib/wbEconomics.js';
import {yandexEconomics} from '../src/lib/yandexEconomics.js';
import {loadCalculatorContext} from './ozon-calculator-context.mjs';
import {loadWbCalculatorContext} from './wb-economics-history.mjs';
import {loadYandexCalculatorContext} from './yandex-rnp.mjs';
import {fetchOzonCommission} from './ozon-tariff.mjs';
import {fetchYandexCommission} from './yandex-tariff.mjs';
import {loadTaxSettings} from './tax-settings.mjs';
import {historyDay} from './history-policy.mjs';
import {ApiError} from './data.mjs';

import {limits} from './ai-calculator-fields.mjs';
const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
const num=(n,fallback)=>n==null||String(n).trim()===''?fallback:Number(String(n).replace(',','.'));

export function calculate(market,v,params){
 const {cost,spp,commission,drr,tax,logistics,acquiring,brand,stars,packaging}=v;
 const at=price=>market==='ozon'?ozonEconomics({priceOz:price,cost,sppOz:spp,commissionOz:commission,drrOz:drr,taxRateOz:tax,acquiringOz:acquiring,ozLogisticsMode:'manual',logisticsManualOz:logistics,brandPromotionOz:brand,starsOz:stars,packagingOz:packaging})
  :market==='wb'?wbEconomics({price,cost,spp,commission,drr,taxRate:tax,acquiring,wbLogisticsMode:'manual',logisticsManualWb:logistics})
  :yandexEconomics({priceYm:price,cost,sppYm:spp,commissionYm:commission,drrYm:drr,taxRateYm:tax,acquiringYm:acquiring,ymLogisticsMode:'manual',logisticsManualYm:logistics});
 const metric=params.targetMargin!=null?'margin':params.targetRoi!=null?'roi':null;
 const missing=Object.keys(v).filter(k=>!(metric&&k==='price')&&(!Number.isFinite(v[k])||v[k]<0||v[k]>limits[k]||(!v[k]&&['price','cost'].includes(k))));
 if(missing.length)return {missing};
 let price=v.price;
 if(metric){
  const goal=params.targetMargin??params.targetRoi;
  let lo=1,hi=limits.price;
  const meets=p=>at(p)[metric]+1e-10>=goal;
  if(!meets(hi))return {error:'Цель недостижима при этих ставках в пределах 100 млн ₽'};
  while(lo<hi){
   const mid=Math.floor((lo+hi)/2);
   if(meets(mid))hi=mid;else lo=mid+1;
  }
  price=lo;
 }
 const r=at(price);
 if(!r.valid)return {error:'Проверьте параметры'};
 return {priceBeforeSppRub:price,afterSppRub:round(r.afterSpp),profitRub:round(r.profit),marginPercent:round(r.margin),roiPercent:round(r.roi),expensesRub:Object.fromEntries(Object.entries(r.expenses).map(([k,n])=>[k,round(n)]))};
}

export async function calculator(db,{project,market,code,params}){
 const table=project==='droprise'?'droprise_':'';
 const rows=(await db.query(`select data from ${table}products where data->>'code'=$1 and coalesce(data->>'deletedAt','')='' limit 2`,[code])).rows;
 if(rows.length!==1)throw new ApiError(404,'Нет однозначной карточки');
 const p=rows[0].data;
 const setting=async key=>(await db.query(`select value from ${table}settings where key=$1`,[key])).rows[0]?.value;
 const ctx=market==='ozon'?await loadCalculatorContext(db,project,code):market==='wb'?await loadWbCalculatorContext(db,project,code,params.commission==null?{}:{loadFbsCommission:async()=>({value:params.commission})}):await loadYandexCalculatorContext(db,code);
 const month=historyDay().slice(0,7);
 const rates=(await loadTaxSettings(db,month))[project==='melori'?'chatova':market==='wb'?'kapitin':'moskvin'];
 const read=k=>round(ctx[k]?.value);
 const inputs={price:read('price'),cost:read('cost'),spp:read('spp'),drr:read('drr'),logistics:read('logistics'),
  commission:market==='wb'?read('commission'):null,
  tax:['usn-income','ausn-income'].includes(rates?.regime)?rates.rate+rates.vatRate:null,
  acquiring:market==='wb'?num((await setting('unitConst'))?.acqWb,2.5):market==='ym'?num(p.acquiringYm,1.6):num(p.acquiringOz,1)};
 if(market==='ozon')Object.assign(inputs,{brand:num(p.brandPromotionOz,0),stars:num(p.starsOz,0),packaging:num(p.packagingOz,0)});
 for(const k of Object.keys(inputs))if(params[k]!=null)inputs[k]=params[k];
 const details={inputs,scenario:params,costDay:ctx.cost?.day,preliminary:ctx.cost?.uncertain,fromRnp:ctx.from,toRnp:ctx.to,taxMonth:month};
 if(market==='ozon'&&params.commission==null){
  const cfg=await setting('ozCfg');
  const offers=(await db.query("select payload->'products' as products from app_private.stock_snapshots where project=$1 and marketplace='ozon' order by snapshot_day desc limit 1",[project])).rows[0]?.products||[];
  const ids=[...new Set(offers.filter(x=>String(x.offer_id).split('_')[0]===code).map(x=>x.offer_id))];
  if(cfg?.apiKey&&cfg.clientId)inputs.commission=round((await fetchOzonCommission(cfg,ids.length?ids:[code]).catch(()=>null))?.percent);
 }
 if(market==='ym'&&params.commission==null){
  const cfg=await setting('ymCfg');
  let price=inputs.price;
  if(!(price>0))return {...details,missing:['commission']};
  for(let i=0;i<4;i++){
   inputs.commission=round((await fetchYandexCommission(cfg,code,price).catch(()=>null))?.percent);
   const result=calculate(market,inputs,params);
   if(!result.priceBeforeSppRub||result.priceBeforeSppRub===price)return {...details,...result};
   price=result.priceBeforeSppRub;
  }
  return {...details,error:'Тариф меняется при подборе цены. Уточните комиссию.'};
 }
 return {...details,...calculate(market,inputs,params)};
}
