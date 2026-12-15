import {logisticsPerSale} from './logistics-history.mjs';
import {historyDay} from './history-policy.mjs';
import {priceHistoryView} from './price-history.mjs';
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const numeric=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));

export function calculatorContext({code,today,orders={},advertising={},logistics=[],buyers=[],cost=null,prices=[],accountId}) {
 const from=shift(today,-14),to=shift(today,-1),days=Array.from({length:14},(_,i)=>shift(from,i));
 let expenseCents=0,units=0,logisticsDays=0,sellerSum=0,buyerSum=0,sppDays=0,adSpend=0,orderSum=0,adDays=0;
 for(const row of logistics){
  const item=logisticsPerSale(row.item);
  if(!days.includes(row.day)||!item)continue;
  expenseCents+=item.expenseCents;units+=item.netSoldUnits;logisticsDays++;
 }
 const buyerDays=new Map(buyers.filter(row=>String(row.payload?.accountId)===String(accountId)&&accountId!=null).map(row=>[row.key.slice(11),row.payload]));
 for(const day of days){
  const order=orders.dailyProducts?.[day]?.[code],buyer=buyerDays.get(day)?.items?.[code];
  if(order?.orders>0&&order.orderSum>0&&buyer?.complete&&buyer.units===order.orders&&numeric(buyer.sumCents)&&buyer.sumCents>=0){
   sellerSum+=Number(order.orderSum);buyerSum+=Number(buyer.sumCents)/100;sppDays++;
  }
  // Отсутствие товара в полном дневном отчёте — ноль; отсутствие отчёта — пропуск.
  const ordersKnown=Object.hasOwn(orders.dailyProducts||{},day)||orders.orders?.[day]?.n===0;
  if(ordersKnown&&advertising.dayMeta?.[day]?.complete){
   const spend=advertising.dailyProducts?.[day]?.[code]??0,sum=order?.orderSum??0;
   if(numeric(spend)&&Number(spend)>=0&&numeric(sum)&&Number(sum)>=0){adSpend+=Number(spend);orderSum+=Number(sum);adDays++;}
  }
 }
 const discount=sellerSum>0?(sellerSum-buyerSum)/sellerSum*100:null;
 const lastCost=cost?.value?.items?.[code],costDay=cost?.key?.slice(14);
 const latestOrder=Object.keys(orders.dailyProducts||{}).filter(day=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&day<=today).sort().reverse().map(day=>({day,...orders.dailyProducts[day]?.[code]})).find(x=>x.orders>0&&numeric(x.orderSum)&&x.orderSum>0);
 const priceDays=priceHistoryView(prices.filter(row=>String(row.account_id)===String(accountId)&&accountId!=null));
 const priceDay=Object.keys(priceDays).filter(day=>day<=today&&priceDays[day].items?.[code]).sort().at(-1);
 let price=latestOrder?{value:latestOrder.orderSum/latestOrder.orders,day:latestOrder.day,source:'orders',orders:latestOrder.orders,orderSum:latestOrder.orderSum}:{value:null};
 if(priceDay&&(!latestOrder||priceDay>latestOrder.day)){
  const snapshot=priceDays[priceDay],range=snapshot.items[code];
  price={value:range.min===range.max?range.min:null,min:range.min,max:range.max,day:priceDay,source:'snapshot',capturedAt:snapshot.capturedAt};
 }
 return {from,to,days:14,
  logistics:{value:units>0&&expenseCents>=0?expenseCents/100/units:null,days:logisticsDays,units,expenseCents},
  spp:{value:discount>=0&&discount<=100?discount:null,days:sppDays,sellerSum,buyerSum},
  drr:{value:orderSum>0?adSpend/orderSum*100:null,days:adDays,adSpend,orderSum},
  cost:numeric(lastCost?.average)&&lastCost.average>=0&&costDay<=today?{value:Number(lastCost.average),day:costDay,uncertain:cost.value.uncertain!==false||lastCost.uncertain!==false,source:cost.value.source,calculatedAt:cost.value.calculatedAt}: {value:null},
  price,
 };
}

export async function loadCalculatorContext(pool,project,code,{now=new Date()}={}) {
 if(!['melori','droprise'].includes(project)||!code||code.length>100)throw Error('Некорректный товар');
 const table=project==='melori'?'settings':'droprise_settings',today=historyDay(now),from=shift(today,-14),to=shift(today,-1);
 const [settings,logistics,buyers,cost,prices]=await Promise.all([
  pool.query(`select key,value from ${table} where key = any($1::text[])`,[['ozSum','ozAd','ozCfg']]),
  pool.query(`select accrual_day::text as day,payload->'items'->$4::text as item from app_private.ozon_logistics_days
    where project=$1 and accrual_day between $2 and $3 and payload->>'accountId'=(select value->>'clientId' from ${table} where key='ozCfg')`,[project,from,to,code]),
  pool.query('select key,payload from app_private.ozon_buyer_price_cache where project=$1 and key between $2 and $3',[project,'ozBuyerDay:'+from,'ozBuyerDay:'+to]),
  pool.query(`select key,value from ${table} where key >= 'inventoryCost:' and key <= $1 and value->>'version'='2' and (key < 'inventoryCost:2026-12-01' or value->>'direct'='true') and (value->'items'->$2::text->>'average') is not null order by key desc limit 1`,['inventoryCost:'+today,code]),
  pool.query(`select snapshot_day::text,captured_at,account_id,payload from app_private.price_snapshots where project=$1 and snapshot_day<=$2 and account_id=(select value->>'clientId' from ${table} where key='ozCfg') and exists (select 1 from jsonb_array_elements(payload->'items') offer where split_part(offer->>'offer_id','_',1)=$3 and offer->'price'->>'currency_code'='RUB') order by snapshot_day desc limit 1`,[project,today,code]),
 ]);
 const values=Object.fromEntries(settings.rows.map(row=>[row.key,row.value]));
 return calculatorContext({code,today,orders:values.ozSum||{},advertising:values.ozAd||{},logistics:logistics.rows,buyers:buyers.rows,cost:cost.rows[0],prices:prices.rows,accountId:values.ozCfg?.clientId});
}
