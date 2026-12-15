import {readFile} from 'node:fs/promises';
import {historyDay,historyCutoff,mergeMetricSetting} from './history-policy.mjs';
import {sellerAmount} from './ozon-order-amount.mjs';
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const tableFor=project=>project==='melori'?'settings':'droprise_settings';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const read=async(pool,table,key)=>(await pool.query('select payload as value from app_private.ozon_buyer_price_cache where project=$1 and key=$2',[table==='settings'?'melori':'droprise',key])).rows[0]?.value;
const save=async(pool,table,key,value)=>pool.query('insert into app_private.ozon_buyer_price_cache(project,key,payload) values($1,$2,$3::jsonb) on conflict(project,key) do update set payload=excluded.payload,updated_at=now()',[table==='settings'?'melori':'droprise',key,JSON.stringify(value)]);
const priceKey=(schema,number)=>'ozBuyerPosting:'+schema+':'+number;
export function buyerLines(posting){
 if(!Array.isArray(posting.products))throw Error('BUYER_PRODUCTS');
 const finance=new Map();for(const f of posting.financial_data?.products||[]){const key=String(f.product_id);if(finance.has(key))throw Error('BUYER_DUPLICATE_SKU');finance.set(key,f);}
 return posting.products.map(p=>{
  const quantity=Number(p.quantity),code=String(p.offer_id||'').split('_')[0],sku=String(p.sku||'');
  if(!code||!sku||!Number.isInteger(quantity)||quantity<=0)throw Error('BUYER_QUANTITY');
  const f=finance.get(sku),raw=f?.customer_price,amount=raw!=null&&typeof raw==='object'?raw.amount:raw,currency=raw!=null&&typeof raw==='object'?raw.currency:f?.customer_currency_code;
  const price=amount!==''&&amount!=null?Number(amount):NaN;
  const cents=currency==='RUB'&&Number.isFinite(price)&&price>=0?Math.round(price*100):null;
  const rawSeller=p.price!=null&&typeof p.price==='object'?p.price.amount:p.price;
  const seller=rawSeller!==''&&rawSeller!=null?Number(rawSeller):NaN;
  const sellerCurrency=(p.price!=null&&typeof p.price==='object'?p.price.currency:p.currency_code)||f?.currency_code||'RUB';
  return {code,sku,quantity,cents,currency:currency||null,name:String(p.name||code).slice(0,80),sellerCents:sellerCurrency==='RUB'&&Number.isFinite(seller)&&seller>=0?Math.round(seller*100):null};
 });
}
// В сводке считаем все единицы по цене продавца. Отмены не участвуют
// в средней цене покупателя и в расчёте заказов РНП.
export function summaryOrders(postings,cancelled){
 const items=Object.create(null);
 for(const group of [postings,cancelled])for(const po of group)for(const line of po.lines){
  const item=items[line.code]??={units:0,cancelledUnits:0,sellerSumCents:0};
  item.units+=line.quantity;
  if(group===cancelled)item.cancelledUnits+=line.quantity;
  item.sellerSumCents=item.sellerSumCents==null||line.sellerCents==null?null:
   item.sellerSumCents+line.sellerCents*line.quantity;
 }
 return items;
}
export function buyerOrderDay(postings){
 const dailyProducts={},names={};let units=0,sumCents=0;
 for(const po of postings)for(const line of po.lines){
  if(line.sellerCents==null)return null;
  const item=dailyProducts[line.code]||=( {orders:0,orderSum:0} );item.orders+=line.quantity;item.orderSum+=line.sellerCents*line.quantity;
  const name=names[line.name||line.code]||=( {n:0,sum:0} );name.n+=line.quantity;name.sum+=line.sellerCents*line.quantity;
  units+=line.quantity;sumCents+=line.sellerCents*line.quantity;
 }
 for(const x of Object.values(dailyProducts))x.orderSum/=100;for(const x of Object.values(names))x.sum/=100;
 return {dailyProducts,orders:{n:units,sum:sumCents/100,p:names}};
}
export function buyerDay(postings,{day,capturedAt=new Date().toISOString()}={}){
 const items={},seen=new Set();for(const po of postings){
  const key=po.schema+':'+po.number;if(seen.has(key))throw Error('BUYER_DUPLICATE_POSTING');seen.add(key);
  for(const line of po.lines){const x=items[line.code]||=( {units:0,pricedUnits:0,sumCents:0,sellerSumCents:0,schemas:{},missing:[]} );x.units+=line.quantity;x.schemas[po.schema]=(x.schemas[po.schema]||0)+line.quantity;
   x.sellerSumCents=x.sellerSumCents==null||line.sellerCents==null?null:x.sellerSumCents+line.sellerCents*line.quantity;
   if(line.cents!=null){x.pricedUnits+=line.quantity;x.sumCents+=line.cents*line.quantity;}else x.missing.push({schema:po.schema,posting:po.number,sku:line.sku,currency:line.currency,quantity:line.quantity});
  }
 }
 for(const x of Object.values(items)){x.complete=x.units===x.pricedUnits;x.priceAfter=x.complete&&x.units>0?x.sumCents/100/x.units:null;}
 return {version:1,day,capturedAt,complete:Object.values(items).every(x=>x.complete),postings:postings.length,items,source:'Ozon: FBO /v2/posting/fbo/get, FBS /v4/posting/fbs/list; financial_data.products.customer_price, products.price; RUB'};
}
// В старых дневных снимках complete подтверждает только цену покупателя.
// Дозагрузка использует ту же очередь и лимит запросов, что и обычная синхронизация.
async function sellerRepair(pool,table,days,accountId,cutoff,now){
 const last=await read(pool,table,'ozSellerAttempts');
 const attempts=last?.accountId===accountId?last.days:{};
 const dates=[...days.keys()].filter(day=>{
  const saved=days.get(day);
  return day<cutoff&&saved?.version===1&&saved.day===day&&saved.accountId===accountId&&
   now-(attempts[day]??0)>=86400000&&Object.values(saved.items||{}).some(x=>x.units>0&&x.sellerSumCents==null);
 }).sort().reverse();
 if(!dates.length)return;
 const {rows}=await pool.query(`select value->'dailyProducts' as metrics,coalesce(value->>'accountId',value->>'clientId') as account from ${table} where key='ozSum'`);
 const metrics=rows[0]?.account==null||rows[0].account===accountId?rows[0]?.metrics:null;
 for(const day of dates){
  const codes=Object.entries(days.get(day).items)
   .filter(([code,item])=>item.units>0&&sellerAmount(item,metrics?.[day]?.[code])==null)
   .map(([code])=>code);
  if(!codes.length)continue;
  await save(pool,table,'ozSellerAttempts',{accountId,days:{...attempts,[day]:now}});
  return {day,codes};
 }
}

export function withSellerAmounts(saved,fresh,codes){
 if(!saved||saved.accountId!==fresh.accountId||saved.day!==fresh.day||saved.version!==1)return saved;
 const items={...saved.items};
 let changed=false;
 for(const code of codes){
  const old=items[code],candidate=fresh.items[code];
  if(!old||old.sellerSumCents!=null||!candidate||candidate.units!==old.units||
    !Number.isSafeInteger(candidate.sellerSumCents)||candidate.sellerSumCents<0)continue;
  if(!old.schemas||['fbo','fbs'].some(k=>(old.schemas[k]??0)!==(candidate.schemas[k]??0)))continue;
  if(old.complete&&(!candidate.complete||candidate.sumCents!==old.sumCents))continue;
  items[code]={...old,sellerSumCents:candidate.sellerSumCents};
  changed=true;
 }
 return changed?{...saved,items}:saved;
}

export async function buyerPriceTick(pool,project,{fetcher=fetch,pause=wait,maxRequests=50,now=new Date()}={}){
 const table=tableFor(project),today=historyDay(now),cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;if(!cfg?.clientId||!cfg?.apiKey)return;
 let job=await read(pool,table,'ozBuyerSync');
 // Старая очередь уже отбросила часть отправлений. Начинаем день заново.
 if(job&&(job.accountId!==String(cfg.clientId)||job.phase!=='done'&&!job.cancelled))job=null;
 if(job?.nextAt>Date.now())return;
 let requests=0;
 const call=async(path,body)=>{
  if(requests>=maxRequests)return null;
  if(requests)await pause(500);requests++;
  const r=await fetcher('https://api-seller.ozon.ru'+path,{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  if(!r.ok){const error=Error('BUYER_HTTP_'+r.status);error.retryAfter=Math.max(300000,Number(r.headers.get('retry-after')||300)*1000);throw error;}return r.json();
 };
 try{
  while(requests<maxRequests){
   if(!job||job.phase==='done'){
    const stored=(await pool.query("select key,payload as value from app_private.ozon_buyer_price_cache where project=$1 and key like 'ozBuyerDay:%'",[project])).rows;
    const days=new Map(stored.map(x=>[x.key.slice(11),x.value]));let day;
    const accountId=String(cfg.clientId);
    const cutoff=historyCutoff(today);
    for(let i=0;i<31;i++){
     const d=shift(today,-i),saved=days.get(d);
     const recent=Date.now()-Date.parse(saved?.capturedAt)<(d===today?3600000:6*3600000);
     if(saved?.accountId===accountId&&(d<cutoff?saved.complete||recent:saved.summaryOrders&&recent))continue;
     day=d;break;
    }
    const repair=(!day||day<historyCutoff(today))&&await sellerRepair(pool,table,days,accountId,historyCutoff(today),now.getTime());
    if(repair)day=repair.day;
    // У закрытых дней дополняем только сводку из списков FBO/FBS.
    // Цены покупателя и сохранённая история РНП остаются неизменными.
    const summaryOnly=!day;
    if(summaryOnly)day=[...days.keys()].filter(d=>{
     const saved=days.get(d);
     return d<cutoff&&saved?.accountId===accountId&&saved.day===d&&saved.version===1&&!saved.summaryOrders;
    }).sort().pop();
    if(!day){job={phase:'done',accountId,nextAt:Date.now()+3600000};break;}
    job={accountId,day,summaryOnly,repairCodes:repair?.codes,phase:'fbo',cursor:'',postings:[],cancelled:[],results:[],index:0,startedAt:new Date().toISOString()};
   }
   if(job.phase==='fbo'||job.phase==='fbs'){
    const schema=job.phase,body={dir:'ASC',filter:{since:shift(job.day,-1)+'T21:00:00.000Z',to:new Date(Math.min(Date.parse(job.day+'T20:59:59.999Z'),now.getTime())).toISOString()},limit:100,with:{financial_data:schema==='fbs',analytics_data:false},...(job.cursor?{cursor:job.cursor}:{})};
    const data=await call(schema==='fbo'?'/v3/posting/fbo/list':'/v4/posting/fbs/list',body);if(!data)break;
    const response=data.result||data,rows=response.postings;
    if(!Array.isArray(rows)||typeof response.has_next!=='boolean')throw Error('BUYER_LIST_RESPONSE');
    const seen=new Set([...job.postings,...job.cancelled].map(x=>x.schema+':'+x.number));
    const page=[],cancelled=[];
    for(const po of rows){const number=String(po.posting_number||'');if(!number||seen.has(schema+':'+number))throw Error('BUYER_LIST_DUPLICATE');seen.add(schema+':'+number);
     const processed=po.in_process_at||po.created_at;if(!processed||!Number.isFinite(Date.parse(processed)))throw Error('BUYER_ORDER_DATE');
     if(historyDay(new Date(processed))!==job.day)continue;
     if(job.repairCodes&&po.status==='cancelled')continue;
     const lines=buyerLines(po);
     if(job.repairCodes&&!lines.some(line=>job.repairCodes.includes(line.code)))continue;
     (po.status==='cancelled'?cancelled:page).push({schema,number,lines});
    }
    job.postings.push(...page);job.cancelled.push(...cancelled);
    if(response.has_next){if(!rows.length||!response.cursor||response.cursor===job.cursor)throw Error('BUYER_CURSOR');job.cursor=response.cursor;}
    else{job.phase=schema==='fbo'?'fbs':job.summaryOnly?'commit':'details';job.cursor='';}
   }else if(job.phase==='details'){
    if(job.index>=job.postings.length){job.phase='commit';continue;}
    const po=job.postings[job.index];let lines=po.lines;
    if(job.repairCodes||po.schema==='fbo'||lines.some(x=>x.cents==null||x.sellerCents==null)){
     const cached=job.repairCodes?null:await read(pool,table,priceKey(po.schema,po.number));
     const usable=cached?.accountId===String(cfg.clientId)&&cached.lines?.every(x=>x.sellerCents!=null)&&Date.now()-Date.parse(cached.capturedAt)<24*3600000;
     if(usable)lines=cached.lines;
     else{
      const data=await call(po.schema==='fbo'?'/v2/posting/fbo/get':'/v3/posting/fbs/get',{posting_number:po.number,with:{financial_data:true,analytics_data:false}});if(!data)break;
      const detail=data.result||data;if(String(detail.posting_number)!==po.number)throw Error('BUYER_DETAIL_ID');lines=buyerLines(detail);
      if(job.repairCodes&&detail.status==='cancelled')throw Error('BUYER_DETAIL_QUANTITY');
     }
     const signature=list=>JSON.stringify(list.map(x=>[x.sku,x.code,x.quantity]).sort((a,b)=>a[0].localeCompare(b[0])));
     if(signature(lines)!==signature(po.lines))throw Error('BUYER_DETAIL_QUANTITY');
     if(job.repairCodes){
      for(const line of lines){
       const source=po.lines.find(x=>x.sku===line.sku&&x.code===line.code);
       if(source?.sellerCents!=null&&source.sellerCents!==line.sellerCents)line.sellerCents=null;
      }
     }
     if(!job.repairCodes&&!usable&&lines.every(x=>x.cents!=null))await save(pool,table,priceKey(po.schema,po.number),{accountId:String(cfg.clientId),capturedAt:new Date().toISOString(),lines});
    }
    job.results.push({schema:po.schema,number:po.number,lines});job.index++;
   }else if(job.phase==='commit'){
    const old=await read(pool,table,'ozBuyerDay:'+job.day);
    if(job.summaryOnly){
     if(old?.accountId===job.accountId&&old.day===job.day&&!old.summaryOrders)
      await save(pool,table,'ozBuyerDay:'+job.day,{...old,summaryOrders:summaryOrders(job.postings,job.cancelled)});
     job={phase:'done',accountId:job.accountId};
     break;
    }
    if(job.results.length!==job.postings.length)throw Error('BUYER_INCOMPLETE');
    const value={...buyerDay(job.results,{day:job.day}),accountId:String(cfg.clientId)};
    if(job.repairCodes){
     const updated=withSellerAmounts(old,value,job.repairCodes);
     if(updated!==old)await save(pool,table,'ozBuyerDay:'+job.day,updated);
     job={phase:'done',accountId:String(cfg.clientId)};
     break;
    }
    value.summaryOrders=summaryOrders(job.results,job.cancelled);
    if(old?.accountId===String(cfg.clientId)&&job.day<historyCutoff(today)){
     for(const [code,item] of Object.entries(old.items||{}))if(item.complete)value.items[code]=item;
     value.complete=Object.values(value.items).every(x=>x.complete);
    }
    const facts=buyerOrderDay(job.postings);
    if(facts&&job.day>=historyCutoff(today)){
     const previous=(await pool.query(`select value from ${table} where key='ozSum'`)).rows[0]?.value||{};
     const merged=mergeMetricSetting('ozSum',previous,{ordersComplete:true,updatedAt:new Date().toISOString(),dailyProducts:{[job.day]:facts.dailyProducts},orders:{[job.day]:facts.orders}});
     await pool.query(`insert into ${table}(key,value) values('ozSum',$1::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,[JSON.stringify(merged)]);
    }
    await save(pool,table,'ozBuyerDay:'+job.day,value);job={phase:'done',accountId:String(cfg.clientId)};
   }else throw Error('BUYER_PHASE');
   job.error=null;job.nextAt=0;await save(pool,table,'ozBuyerSync',job);
  }
  job.nextAt=Math.max(job.nextAt||0,Date.now()+60000);
 }catch(error){job||={phase:'done',accountId:String(cfg.clientId)};job.error=/^BUYER_[A-Z_0-9]+$/.test(error.message)?error.message:'BUYER_SYNC_FAILED';job.nextAt=Date.now()+Math.max(error.retryAfter||300000,60000);if(job.repairCodes||['BUYER_DETAIL_QUANTITY','BUYER_CURSOR','BUYER_LIST_DUPLICATE','BUYER_LIST_RESPONSE'].includes(job.error))job={phase:'done',accountId:String(cfg.clientId),error:job.error,nextAt:job.nextAt};}
 await save(pool,table,'ozBuyerSync',job);
 return {project,phase:job.phase,day:job.day,index:job.index,total:job.postings?.length,error:job.error||null,requests};
}
export async function startBuyerPriceHistory(pool){
 await pool.query(await readFile(new URL('./sql/008-buyer-price-history.sql',import.meta.url),'utf8'));
 let running=false;const tick=async()=>{if(running)return;running=true;let c;try{c=await pool.connect();if(!(await c.query('select pg_try_advisory_lock(74380923) as locked')).rows[0].locked)return;try{for(const project of ['melori','droprise'])await buyerPriceTick(pool,project);}finally{await c.query('select pg_advisory_unlock(74380923)');}}catch{console.error('buyer_price_history_failed');}finally{c?.release();running=false;}};
 void tick();const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);
}
