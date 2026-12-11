import {readFile} from 'node:fs/promises';
import {moscowDay} from './stock-history.mjs';
export async function collectPrices(cfg,{fetcher=fetch}={}){
 const items=[],cursors=new Set();let cursor='';
 for(let page=0;page<1000;page++){
  const response=await fetcher('https://api-seller.ozon.ru/v5/product/info/prices',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({filter:{visibility:'ALL'},limit:1000,cursor}),signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error('PRICE_HTTP_'+response.status);
  const data=await response.json();
  if(!Array.isArray(data.items))throw new Error('PRICE_INVALID_RESPONSE');
  items.push(...data.items.map(x=>({offer_id:x.offer_id,product_id:x.product_id,price:x.price,commissions:x.commissions})));
  if(!data.items.length||!data.cursor){
   const total=data.total_items??data.total;
   if(total!=null&&Number(total)!==items.length)throw new Error('PRICE_INCOMPLETE');
   if(new Set(items.map(x=>x.product_id)).size!==items.length)throw new Error('PRICE_DUPLICATE');
   return {v:1,source:'/v5/product/info/prices',items};
  }
  if(cursors.has(data.cursor))throw new Error('PRICE_CURSOR_REPEAT');
  cursor=data.cursor;cursors.add(cursor);
 }
 throw new Error('PRICE_PAGE_LIMIT');
}
export async function collectWbPrices(cfg,{fetcher=fetch,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 const items=[],seen=new Set();
 for(let offset=0;offset<1000000;offset+=1000){
  const response=await fetcher(`https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter?limit=1000&offset=${offset}`,{headers:{Authorization:cfg.apiKey},signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('PRICE_HTTP_'+response.status);
  const data=await response.json(),rows=data?.data?.listGoods;
  if(!Array.isArray(rows))throw new Error('PRICE_INVALID_RESPONSE');
  for(const row of rows){if(!row.nmID||seen.has(row.nmID))throw new Error('PRICE_DUPLICATE');seen.add(row.nmID);items.push(row);}
  if(rows.length<1000)return {v:1,source:'/api/v2/list/goods/filter',items};
  await pause(700);
 }
 throw new Error('PRICE_PAGE_LIMIT');
}
export function priceHistoryView(snapshots,marketplace='ozon'){
 const days={};
 for(const snapshot of snapshots){
  const groups=new Map();
  const addPrice=(key,value,variant)=>{
   if(!Number.isFinite(value)||value<=0)return;
   if(!groups.has(key))groups.set(key,new Map());
   const group=groups.get(key);
   if(!group.has(value))group.set(value,new Set());
   if(variant)group.get(value).add(variant);
  };
  for(const row of snapshot.payload.items||[]){
   if(marketplace==='wb'){
    if(row.currencyIsoCode4217!=='RUB'||!row.nmID)continue;
    for(const size of row.sizes||[]){
     const variant=size.techSizeName ? 'Размер '+size.techSizeName : size.sizeID ? 'ID размера '+size.sizeID : '';
     addPrice(String(row.nmID),Number(size.discountedPrice),variant);
    }
    continue;
   }
   const key=String(row.offer_id||'').split('_')[0],p=row.price;
   if(!key||p?.currency_code!=='RUB')continue;
   const value=Number(p.marketing_seller_price)>0?Number(p.marketing_seller_price):Number(p.price);
   addPrice(key,value,row.offer_id);
  }
  const items=Object.fromEntries([...groups].map(([key,group])=>{
   const prices=[...group.keys()].sort((a,b)=>a-b);
   const summary={min:prices[0],max:prices.at(-1)};
   if(prices.length>1)summary.details=prices.map(value=>({value,variants:[...group.get(value)].sort()}));
   return [key,summary];
  }));
  days[String(snapshot.snapshot_day).slice(0,10)]={capturedAt:snapshot.captured_at,items};
 }
 return days;
}
export async function startPriceHistory(pool,{enabled=true,logger=console}={}){
 if(!enabled)return ()=>{};
 await pool.query(await readFile(new URL('./sql/004-price-history.sql',import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('./sql/005-wb-price-history.sql',import.meta.url),'utf8'));
 let running=false;
 const tick=async()=>{
  const now=new Date();
  // 23:59 МСК. После полуночи не подставляем новую цену во вчерашний день.
  if(running||now.getUTCHours()!==20||now.getUTCMinutes()!==59)return;
  running=true;let connection;
  try{
   connection=await pool.connect();
   if(!(await connection.query('select pg_try_advisory_lock(74380915) as locked')).rows[0].locked)return;
   try{
    const day=moscowDay(now);
    for(const project of ['melori','droprise'])for(const marketplace of ['ozon','wb']){
     const historyTable=marketplace==='wb'?'wb_price_snapshots':'price_snapshots';
     if((await connection.query(`select 1 from app_private.${historyTable} where project=$1 and snapshot_day=$2`,[project,day])).rowCount)continue;
     try{
      const table=project==='melori'?'settings':'droprise_settings';
      const settings=Object.fromEntries((await connection.query(`select key,value from ${table} where key=any($1)`,[['ozCfg','wbApiKey','wbAdKey']])).rows.map(x=>[x.key,x.value]));
      const cfg=marketplace==='ozon'?settings.ozCfg:{apiKey:settings.wbApiKey||settings.wbAdKey};
      if(!cfg?.apiKey||(marketplace==='ozon'&&!cfg.clientId))throw new Error('PRICE_NO_CREDENTIALS');
      let payload;
      try{payload=await (marketplace==='wb'?collectWbPrices:collectPrices)(cfg);}catch(error){
       if(marketplace==='wb'&&['PRICE_HTTP_401','PRICE_HTTP_403'].includes(error.message)&&settings.wbAdKey&&settings.wbAdKey!==cfg.apiKey)payload=await collectWbPrices({apiKey:settings.wbAdKey});else throw error;
      }
      const captured=new Date();
      if(moscowDay(captured)!==day)throw new Error('PRICE_DAY_ENDED');
      await connection.query(`insert into app_private.${historyTable}(project,snapshot_day,captured_at,account_id,payload) values($1,$2,$3,$4,$5) on conflict do nothing`,[project,day,captured,marketplace==='ozon'?String(cfg.clientId):project,JSON.stringify(payload)]);
      logger.info('price_snapshot_saved',{project,marketplace,day,items:payload.items.length});
     }catch{logger.error('price_snapshot_failed',{project,marketplace,day});}
    }
   }finally{await connection.query('select pg_advisory_unlock(74380915)');}
  }catch{logger.error('price_history_failed');}finally{connection?.release();running=false;}
 };
 void tick();const timer=setInterval(()=>void tick(),10000);timer.unref();return ()=>clearInterval(timer);
}
