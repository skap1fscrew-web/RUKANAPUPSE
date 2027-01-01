import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {ozonProductDisplay} from './ozon-product-display.mjs';
const sleep=(ms,signal)=>delay(ms,undefined,{signal});
export const moscowDay=(now=new Date())=>new Date(now.getTime()+3*3600000).toISOString().slice(0,10);
export async function collectStocks(marketplace,cfg,{fetcher=fetch,pause=sleep,signal,allowPartialAnalytics=false,closing=false,startDelayMs=0}={}) {
 const final=closing&&marketplace==='ozon';
 if(marketplace==='ozon'&&startDelayMs)await pause(startDelayMs,signal);
 const retries=final?3:2;
 const transient=[2000,5000,10000];
 const request=async(path,body)=>{
  for(let attempt=0;attempt<=retries;attempt++){
   signal?.throwIfAborted();
   const timeout=AbortSignal.timeout(final?12000:60000);
   let response;
   try{response=await fetcher((marketplace==='ozon'?'https://api-seller.ozon.ru':'https://seller-analytics-api.wildberries.ru')+path,{
    method:'POST',headers:marketplace==='ozon'?{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'}:{Authorization:cfg.apiKey,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,timeout]):timeout});
   }catch(error){
    if(!final||attempt>=retries||signal?.aborted||!(timeout.aborted||error instanceof TypeError))throw error;
    await pause(transient[attempt],signal);
    continue;
   }
   if((response.status===429||response.status>=500)&&attempt<retries){
    if(marketplace==='wb'){
     await pause(Math.min(60000,Math.max(20000,Number(response.headers.get('retry-after')||20)*1000)),signal);
     continue;
    }
    const retry=response.headers.get('retry-after');
    const wait=retry && !Number.isFinite(Number(retry)) ? Date.parse(retry)-Date.now() : Number(retry)*1000;
    const backoff=final?(response.status===429?[7000,12000,18000]:transient)[attempt]:20000*(attempt+1);
    const ms=Math.max(backoff,Number.isFinite(wait)?wait:0);
    if(ms>600000)throw Error('HTTP_'+response.status);
    try{await pause(ms,signal);}catch(error){
     if(signal?.aborted)throw Error('HTTP_'+response.status);
     throw error;
    }
    continue;
   }
   if(!response.ok)throw new Error('HTTP_'+response.status);
   return response.json();
  }
 };
 const call=async(path,body)=>{
  try{return await request(path,body);}
  catch(error){
   if(marketplace==='ozon'&&error instanceof Error)
    error.stockStage=({'/v3/product/list':'CATALOGUE','/v3/product/info/list':'DETAILS','/v1/analytics/stocks':'ANALYTICS'})[path];
   throw error;
  }
 };
 if(marketplace==='wb'){
  const rows=[];let offset=0;
  for(let page=0;page<100;page++){
   const data=await call('/api/analytics/v1/stocks-report/wb-warehouses',{limit:1000,offset});
   if(!Array.isArray(data?.data?.items))throw new Error('WB_INVALID_RESPONSE');
   const batch=data.data.items;rows.push(...batch);
   if(batch.length<1000)return {v:1,source:'wb-warehouses',rows,scope:'WB warehouses; raw size and warehouse identities preserved'};
   offset+=batch.length;await pause(20000,signal);
  }
  throw new Error('WB_PAGINATION_LIMIT');
 }
 const catalogue=[];let cursor='';const cursors=new Set();let total;
 for(let page=0;page<1000;page++){
  const data=(await call('/v3/product/list',{filter:{visibility:'ALL'},limit:1000,last_id:cursor})).result;
  const count=data?.total_items??data?.total;
  if(!Array.isArray(data?.items)||count==null||!Number.isInteger(Number(count))||Number(count)<0)throw new Error('OZON_INVALID_CATALOGUE');
  total=Number(count);catalogue.push(...data.items);
  if(catalogue.length>=total)break;
  if(!data.items.length||!data.last_id||cursors.has(data.last_id))throw new Error('OZON_INCOMPLETE_CATALOGUE');
  cursor=data.last_id;cursors.add(cursor);
 }
 const ids=catalogue.map(x=>x.product_id);
 if(new Set(ids).size!==total||ids.length!==total)throw new Error('OZON_CATALOGUE_COUNT');
 const products=[],skus=new Set();
 for(let i=0;i<ids.length;i+=100){
  const batch=ids.slice(i,i+100),data=await call('/v3/product/info/list',{product_id:batch});
  if(!Array.isArray(data.items)||data.items.length!==batch.length||new Set(data.items.map(x=>x.id)).size!==batch.length||data.items.some(x=>!batch.includes(x.id)))throw new Error('OZON_INCOMPLETE_DETAILS');
  for(const item of data.items){
   products.push({id:item.id,offer_id:item.offer_id,sku:item.sku,sources:item.sources,stocks:item.stocks,...ozonProductDisplay(item)});
   if(item.sku)skus.add(item.sku);
   for(const source of item.sources||[])if(source.sku)skus.add(source.sku);
  }
  if(i+100<ids.length)await pause(300,signal);
 }
 const rows=[],seen=new Set(),all=[...skus];
 try {
 for(let i=0;i<all.length;i+=100){
  const batch=all.slice(i,i+100),data=await call('/v1/analytics/stocks',{skus:batch});
  if(!Array.isArray(data.items))throw new Error('OZON_INVALID_STOCKS');
  for(const row of data.items){
   const identity=`${row.sku}:${row.warehouse_id}`;
   if(!batch.includes(row.sku)||seen.has(identity))throw new Error('OZON_DUPLICATE_OR_UNKNOWN_STOCK');
   seen.add(identity);rows.push(row);
  }
  if(i+100<all.length)await pause(2500,signal);
 }
 } catch(error) {
  if(!allowPartialAnalytics)throw error;
  return {v:1,source:'v1/analytics/stocks',products,rows:[],analyticsComplete:false,analyticsError:String(error.message||'OZON_ANALYTICS_FAILED')};
 }
 return {v:1,analyticsComplete:true,source:'v1/analytics/stocks',products,rows,scope:'Ozon warehouse analytics plus product stock totals. Totals and warehouse rows overlap; do not sum them. Seller FBS stocks are not additional physical stock.'};
}
export const isStockClosingTime=(now=new Date())=>now.getUTCHours()===20&&now.getUTCMinutes()===59;
export const stockClosingDeadline=day=>Date.parse(day+'T21:00:00Z');
export const ozonBackupStart=day=>day+'T20:00:00Z';
const backupDeadlines={0:'20:10:00Z',10:'20:20:00Z',20:'20:30:00Z',30:'20:40:00Z',40:'20:50:00Z',50:'20:56:00Z',56:'20:59:00Z'};
const isOzonBackupTime=now=>now.getUTCHours()===20&&Object.hasOwn(backupDeadlines,now.getUTCMinutes());
export async function runStockHistory(pool,{clock=()=>new Date(),logger=console,collector=collectStocks}={}) {
 const now=clock();
 const closing=isStockClosingTime(now);
 if(!closing&&!isOzonBackupTime(now))return;
 const day=moscowDay(now);
 const minute=now.getUTCMinutes();
 const captureFrom=day+'T20:'+String(minute).padStart(2,'0')+':00Z';
 const deadline=closing?stockClosingDeadline(day):Date.parse(day+'T'+backupDeadlines[minute]);
 const signal=AbortSignal.timeout(Math.max(0,deadline-now.getTime()));
 const connection=await pool.connect();
 try {
  if(!(await connection.query('select pg_try_advisory_lock(74380914) as locked')).rows[0].locked)return;
  try {
   const capture=async (project,marketplace)=>{
    if((await connection.query('select 1 from app_private.stock_snapshots where project=$1 and marketplace=$2 and snapshot_day=$3 and captured_at >= $4',[project,marketplace,day,captureFrom])).rowCount)return;
    const table=project==='melori'?'settings':'droprise_settings';
    const settings=Object.fromEntries((await connection.query(`select key,value from public.${table} where key=any($1)`,[['wbApiKey','wbAdKey','ozCfg']])).rows.map(x=>[x.key,x.value]));
    const cfg=marketplace==='ozon'?settings.ozCfg:{apiKey:settings.wbApiKey||settings.wbAdKey};
    const started=clock();
    if(started.getTime()>=deadline)return;
    const attempt=(await connection.query('insert into app_private.stock_snapshot_attempts(project,marketplace,snapshot_day) values($1,$2,$3) returning id',[project,marketplace,day])).rows[0].id;
    try {
     if(!cfg?.apiKey||(marketplace==='ozon'&&!cfg.clientId))throw new Error('MISSING_CREDENTIALS');
     if(clock().getTime()>=deadline)throw new Error('STOCK_DAY_ENDED');
     let payload;
     try{payload=await collector(marketplace,cfg,{signal,closing,startDelayMs:marketplace==='ozon'&&project==='melori'?3000:0});}catch(error){
      if(marketplace==='wb'&&['HTTP_401','HTTP_403'].includes(error.message)&&settings.wbAdKey&&settings.wbAdKey!==cfg.apiKey)payload=await collector(marketplace,{apiKey:settings.wbAdKey},{signal});
      else throw error;
     }
     const captured=clock();
     if(captured.getTime()>=deadline)throw new Error('STOCK_DAY_ENDED');
     await connection.query('insert into app_private.stock_snapshots(project,marketplace,snapshot_day,account_id,started_at,captured_at,payload) values($1,$2,$3,$4,$5,$6,$7) on conflict(project,marketplace,snapshot_day) do update set account_id=excluded.account_id,started_at=excluded.started_at,captured_at=excluded.captured_at,payload=excluded.payload where stock_snapshots.captured_at<$8',[project,marketplace,day,marketplace==='ozon'?String(cfg.clientId):project,started,captured,JSON.stringify(payload),captureFrom]);
     await connection.query("update app_private.stock_snapshot_attempts set status='ok',finished_at=now() where id=$1",[attempt]);
     logger.info('stock_snapshot_saved',{project,marketplace,rows:payload.rows.length});
    }catch(error){
     // Не сохранять тексты API-ответов и секреты в журнал.
     let code=signal.aborted&&!/^HTTP_\d{3}$/.test(error.message)?'STOCK_DAY_ENDED':/^(HTTP_\d{3}|MISSING_CREDENTIALS|WB_[A-Z_]+|OZON_[A-Z_]+|STOCK_DAY_ENDED)$/.test(error.message)?error.message:'COLLECTION_FAILED';
     if(marketplace==='ozon'&&['CATALOGUE','DETAILS','ANALYTICS'].includes(error.stockStage))code='OZON_'+error.stockStage+'_'+code;
     await connection.query("update app_private.stock_snapshot_attempts set status='error',finished_at=now(),error_code=$2 where id=$1",[attempt,code]);
     logger.error('stock_snapshot_failed',{project,marketplace,code});
    }
   };
   const marketplaces=closing?['wb','ozon']:['ozon'];
   const results=await Promise.allSettled(['melori','droprise'].flatMap(project=>marketplaces.map(marketplace=>capture(project,marketplace))));
   const failure=results.find(result=>result.status==='rejected');
   if(failure)throw failure.reason;
  }finally{await connection.query('select pg_advisory_unlock(74380914)');}
 }finally{connection.release();}
}
export async function startStockHistory(pool,{enabled=true,logger=console}={}){
 if(!enabled)return ()=>{};
 await pool.query(await readFile(new URL('./sql/003-stock-history.sql',import.meta.url),'utf8'));
 let running=false;
 const tick=async()=>{const now=new Date();if(running||!(isStockClosingTime(now)||isOzonBackupTime(now)))return;running=true;try{await runStockHistory(pool,{logger});}catch{logger.error('stock_history_failed');}finally{running=false;}};
 void tick();
 const timer=setInterval(()=>void tick(),10000);timer.unref();
 return ()=>clearInterval(timer);
}
