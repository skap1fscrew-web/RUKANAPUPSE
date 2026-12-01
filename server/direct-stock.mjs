export const DIRECT_STOCK_FROM='2026-12-01';
export function directQuantities(products,snapshots,ym){
 const stock={wb:{},ozon:{},ym:ym?.items||{}};
 const wbMap=Object.fromEntries(products.filter(p=>p.wb).map(p=>[String(p.wb),String(p.code)]));
 for(const row of snapshots.wb.payload.rows||[]){const code=wbMap[String(row.nmId)];if(code)stock.wb[code]=(stock.wb[code]||0)+Number(row.quantity||0);}
 const seen=new Set();
 for(const product of snapshots.ozon.payload.products||[]){const code=String(product.offer_id).split('_')[0];for(const row of product.stocks?.stocks||[]){if(row.source!=='fbo')continue;const key=String(row.sku);if(seen.has(key))continue;seen.add(key);if(!Number.isFinite(Number(row.present)))throw Error('OZON_QUANTITY');stock.ozon[code]=(stock.ozon[code]||0)+Number(row.present);}}
 return stock;
}
export async function collectYandexStock(cfg,{fetcher=fetch}={}){
 if(!cfg?.apiKey||!cfg.campaignIds?.includes(149301840))throw Error('YM_CONFIG');
 const items={},rows=[],seen=new Set();
 for(const archived of [false,true]){let cursor='';const cursors=new Set();do{
  const response=await fetcher('https://api.partner.market.yandex.ru/v2/campaigns/149301840/offers/stocks?'+new URLSearchParams({limit:100,...(cursor?{pageToken:cursor}:{})}),{method:'POST',headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify(archived?{archived:true}:{}),signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('YM_HTTP_'+response.status);const data=await response.json();if(data.status==='ERROR'||!Array.isArray(data.result?.warehouses))throw Error('YM_RESPONSE');
  for(const warehouse of data.result.warehouses)for(const offer of warehouse.offers||[]){const key=warehouse.warehouseId+':'+offer.offerId;if(seen.has(key))throw Error('YM_DUPLICATE');seen.add(key);const counts=Object.fromEntries((offer.stocks||[]).map(x=>[x.type,Number(x.count)]));const quantity=counts.FIT??((counts.AVAILABLE||0)+(counts.FREEZE||0));if(!Number.isFinite(quantity)||quantity<0)throw Error('YM_QUANTITY');const code=String(offer.offerId).split('_')[0];items[code]=(items[code]||0)+quantity;rows.push({warehouseId:warehouse.warehouseId,...offer});}
  cursor=data.result.paging?.nextPageToken||'';if(cursor&&cursors.has(cursor))throw Error('YM_PAGINATION');cursors.add(cursor);
 }while(cursor);}
 return {items,rows,source:'Яндекс Маркет Seller API, FBY Москвин 149301840; FIT, резерв уже включён'};
}
export function startYandexStock(pool){
 let running=false;
 const timer=setInterval(async()=>{const now=new Date();if(running||now.getUTCHours()!==20||now.getUTCMinutes()!==59)return;running=true;
 try{const day=new Date(now.getTime()+3*3600000).toISOString().slice(0,10),key='directYmStock:'+day;if((await pool.query('select 1 from droprise_settings where key=$1',[key])).rowCount)return;const cfg=(await pool.query("select value from droprise_settings where key='ymCfg'")).rows[0]?.value;const payload=await collectYandexStock(cfg);if(new Date(Date.now()+3*3600000).toISOString().slice(0,10)!==day)throw Error('YM_DAY_ENDED');await pool.query('insert into droprise_settings(key,value) values($1,$2::jsonb) on conflict(key) do nothing',[key,JSON.stringify({...payload,day,capturedAt:new Date().toISOString()})]);}
 catch{console.error('yandex_stock_failed');}finally{running=false;}
 },10000);timer.unref();return()=>clearInterval(timer);
}
