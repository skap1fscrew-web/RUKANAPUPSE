import {moscowDay} from './stock-history.mjs';
export function stockHistoryView(snapshots,marketplace){
 const days={};
 for(const snapshot of snapshots){
  const day=String(snapshot.snapshot_day).slice(0,10);
  if(day===moscowDay()&&Date.parse(snapshot.captured_at)<Date.parse(day+'T20:59:00Z'))continue;
  if(marketplace==='ozon'&&snapshot.payload.source==='ozon-turnover'){
   days[day]={items:snapshot.payload.availableByCode,ownItems:{},capturedAt:snapshot.captured_at,source:'Оборотная ведомость Ozon · доступно к продаже на конец дня',turnover:true};
   continue;
  }
  if(marketplace==='ozon'&&snapshot.payload.source==='oz-sum-archive'){
   days[day]={items:snapshot.payload.availableByCode,ownItems:{},capturedAt:snapshot.captured_at,source:'Архив отчёта Ozon по доступным остаткам'};
   continue;
  }
  const items={};
  const warehouseCodes=new Set();
  for(const row of snapshot.payload.rows||[]){
   const key=marketplace==='wb'?String(row.nmId??''):String(row.offer_id||'').split('_')[0];
   const quantity=marketplace==='wb'?row.quantity:row.available_stock_count;
   if(marketplace==='ozon'&&key)warehouseCodes.add(key);
   if(!key||quantity==null||!Number.isFinite(Number(quantity)))continue;
   items[key]=(items[key]||0)+Number(quantity);
  }
  const ownItems={};
  const zeroMarketByCode=new Map();
  if(marketplace==='ozon')for(const product of snapshot.payload.products||[]){
   const key=String(product.offer_id||'').split('_')[0];
   if(!key)continue;
   const stocks=product.stocks?.stocks||[];
   // Ozon can omit FBS-only variants from warehouse analytics.
   const zeroMarket=stocks.length>0&&stocks.every(stock=>
    stock.source==='fbs'||(stock.source==='fbo'&&stock.present===0&&stock.reserved===0));
   zeroMarketByCode.set(key,zeroMarketByCode.get(key)!==false&&zeroMarket);
   for(const stock of stocks){
    if(stock.source!=='fbs'||stock.present==null||stock.reserved==null)continue;
    const quantity=Number(stock.present),reserved=Number(stock.reserved);
    if(!Number.isFinite(quantity)||!Number.isFinite(reserved)||quantity<0||reserved<0||reserved>quantity)continue;
    const item=ownItems[key]||(ownItems[key]={quantity:0,reserved:0,available:0});
    item.quantity+=quantity;item.reserved+=reserved;item.available+=quantity-reserved;
   }
  }
  if(Array.isArray(snapshot.payload.rows))for(const [code,zeroMarket] of zeroMarketByCode){
   if(zeroMarket&&!warehouseCodes.has(code))items[code]=0;
  }
  const date=String(snapshot.snapshot_day).slice(0,10);
  days[date]={items,ownItems,capturedAt:snapshot.captured_at};
 }
 return {days};
}
