import {importMarketplaceProducts} from './market-product-import.mjs';
import {collectYandexProductDiscovery} from './market-product-import.mjs';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const baseCode=value=>String(value||'').trim().split('_')[0];
const tableFor=project=>project==='melori'?'settings':'droprise_settings';
const stamp=()=>new Date().toISOString();
const read=async(pool,table,key)=>(await pool.query(`select value from ${table} where key=$1`,[key])).rows[0]?.value;
const save=async(pool,table,key,value)=>pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()`,[key,JSON.stringify(value)]);
export function ozonAvailability(product){
 const status=product.statuses||{},visibility=product.visibility_details||{};
 if(product.is_archived||product.is_autoarchived)return {state:'off',reason:'Карточка в архиве'};
 if(status.is_created===false||visibility.has_price===false||visibility.has_stock===false)return {state:'off',reason:'Нет активной карточки, цены или доступного остатка'};
 if(status.status_failed||status.validation_status==='failed'||status.moderate_status==='declined')return {state:'off',reason:'Карточка не прошла проверку Ozon'};
 const stocks=product.stocks?.stocks;
 const valid=Array.isArray(stocks)&&stocks.every(s=>Number.isFinite(s.present)&&Number.isFinite(s.reserved)&&s.present>=0&&s.reserved>=0&&s.reserved<=s.present);
 const available=valid?stocks.filter(s=>['fbo','fbs'].includes(s.source)).reduce((n,s)=>n+s.present-s.reserved,0):null;
 if(available===0)return {state:'off',available,reason:'Нет доступного остатка FBO/FBS'};
 if(available>0&&visibility.has_price===true&&String(status.status_name).toLowerCase()==='продаётся')return {state:'sale',available,reason:'Продаётся на Ozon; доступен остаток FBO/FBS'};
 return {state:'unknown',available,reason:'Статус продажи не подтверждён Ozon'};
}
export function aggregateAvailability(variants){
 if(!variants.length)return {state:'off',reason:'Товар отсутствует в активном каталоге кабинета'};
 const sale=variants.some(x=>x.state==='sale'),unknown=variants.some(x=>x.state==='unknown');
 return {state:sale?'sale':unknown?'unknown':'off',variants:variants.length,available:variants.every(x=>Number.isFinite(x.available))?variants.reduce((n,x)=>n+x.available,0):null,reason:sale?'Есть доступный вариант товара':unknown?'Данные части вариантов не подтверждены':'Нет вариантов в продаже'};
}
async function request(fetcher,url,token,body,ozon=false){
 const r=await fetcher(url,{method:body?'POST':'GET',headers:ozon?{'Client-Id':String(token.clientId),'Api-Key':token.apiKey,'Content-Type':'application/json'}:{Authorization:token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw Error('HTTP_'+r.status);return r.json();
}
export async function collectOzonAvailability(cfg,products,{fetcher=fetch,pause=wait}={}){
 if(!cfg?.clientId||!cfg?.apiKey)throw Error('MISSING_CREDENTIALS');
 const call=(path,body)=>request(fetcher,'https://api-seller.ozon.ru'+path,cfg,body,true);
 const catalogue=[];let cursor='';const seen=new Set();let total;
 for(let page=0;page<1000;page++){
  const data=(await call('/v3/product/list',{filter:{visibility:'ALL'},limit:1000,last_id:cursor})).result;
  const count=data?.total_items??data?.total;
  if(!Array.isArray(data?.items)||!Number.isInteger(count)||count<0)throw Error('CATALOGUE_RESPONSE');
  total=count;catalogue.push(...data.items);if(catalogue.length===total)break;
  if(catalogue.length>total||!data.items.length||!data.last_id||seen.has(data.last_id))throw Error('CATALOGUE_CURSOR');
  seen.add(data.last_id);cursor=data.last_id;await pause(1100);
 }
 if(catalogue.length!==total||new Set(catalogue.map(x=>x.product_id)).size!==total)throw Error('CATALOGUE_INCOMPLETE');
 const byCode=new Map(),discovered=[];for(let i=0;i<catalogue.length;i+=100){
  const ids=catalogue.slice(i,i+100).map(x=>x.product_id),data=await call('/v3/product/info/list',{product_id:ids});
  if(!Array.isArray(data.items)||data.items.length!==ids.length||new Set(data.items.map(x=>x.id)).size!==ids.length||data.items.some(x=>!ids.includes(x.id)))throw Error('DETAILS_INCOMPLETE');
  for(const p of data.items){const code=baseCode(p.offer_id),availability=ozonAvailability(p);if(!byCode.has(code))byCode.set(code,[]);byCode.get(code).push(availability);discovered.push({code,offerId:p.offer_id,market:'ozon',state:availability.state,name:p.name,image:(Array.isArray(p.primary_image)?p.primary_image[0]:p.primary_image)||p.images?.[0]});}await pause(1100);
 }
 return {checkedAt:stamp(),accountId:String(cfg.clientId),catalogueVersion:1,discovered,items:Object.fromEntries([...new Set([...products.map(p=>String(p.code)),...byCode.keys()])].map(code=>[code,aggregateAvailability(byCode.get(code)||[])]))};
}
export async function collectWbAvailability(tokens,products,snapshot,{fetcher=fetch,pause=wait,project}={}){
 let cards,token;for(const candidate of [...new Set(tokens.filter(x=>typeof x==='string'&&x))]){
  try{if(project){const seller=await request(fetcher,'https://common-api.wildberries.ru/api/v1/seller-info',candidate);if(!seller?.name?.includes(project==='droprise'?'Капитин':'Чатова'))throw Error('WB_ACCOUNT_MISMATCH');}const collected=[];let cursor={limit:100};const seen=new Set();
   for(let page=0;page<1000;page++){
    const data=await request(fetcher,'https://content-api.wildberries.ru/content/v2/get/cards/list',candidate,{settings:{cursor,filter:{withPhoto:-1}}});
    if(!Array.isArray(data.cards)||!Number.isInteger(data.cursor?.total))throw Error('WB_CATALOGUE');collected.push(...data.cards);
    if(data.cursor.total<100){cards=collected;token=candidate;break;}
    const next=JSON.stringify([data.cursor.updatedAt,data.cursor.nmID]);if(seen.has(next)||!data.cards.length)throw Error('WB_CURSOR');seen.add(next);cursor={limit:100,updatedAt:data.cursor.updatedAt,nmID:data.cursor.nmID};await pause(1100);
   }
   if(cards)break;
  }catch(error){if(!['HTTP_401','HTTP_403'].includes(error.message))throw error;}
 }
 if(!cards)throw Error('WB_CATALOGUE_ACCESS');
 const ids=[...new Set(cards.flatMap(p=>(p.sizes||[]).map(s=>s.chrtID)).filter(Number.isFinite))];
 const fbs={};let fbsComplete=true;
 try{
  const warehouses=await request(fetcher,'https://marketplace-api.wildberries.ru/api/v3/warehouses',token);
  if(!Array.isArray(warehouses)||warehouses.some(x=>!Number.isFinite(x.id)||!Number.isInteger(x.deliveryType)))throw Error('WB_WAREHOUSES');
  for(const warehouse of warehouses.filter(x=>x.deliveryType===1))for(let i=0;i<ids.length;i+=1000){
   const batch=ids.slice(i,i+1000),data=await request(fetcher,'https://marketplace-api.wildberries.ru/api/v3/stocks/'+warehouse.id,token,{chrtIds:batch});
   if(!Array.isArray(data.stocks)||data.stocks.some(x=>!batch.includes(x.chrtId)||!Number.isFinite(x.amount)||x.amount<0))throw Error('WB_FBS_STOCKS');
   for(const row of data.stocks)fbs[row.chrtId]=(fbs[row.chrtId]||0)+row.amount;await pause(1100);
  }
 }catch{fbsComplete=false;}
 const fbo={},fboComplete=!!snapshot&&Date.now()-Date.parse(snapshot.captured_at)<48*3600000&&Array.isArray(snapshot.payload?.rows);
 if(fboComplete)for(const row of snapshot.payload.rows){if(!Number.isFinite(row.quantity)||row.quantity<0)throw Error('WB_FBO_STOCKS');fbo[row.nmId]=(fbo[row.nmId]||0)+row.quantity;}
 const byNm=new Map(cards.map(x=>[String(x.nmID),x])),byCode=new Map();for(const card of cards){const code=baseCode(card.vendorCode);if(!byCode.has(code))byCode.set(code,[]);byCode.get(code).push(card);}
 const stateOf=card=>{const a=fboComplete?(fbo[card.nmID]||0):0,b=(card.sizes||[]).reduce((n,s)=>n+(fbs[s.chrtID]||0),0),available=a+b;return {state:available>0?'sale':fboComplete&&fbsComplete?'off':'unknown',available:fboComplete&&fbsComplete?available:null};};
 const items={};for(const p of products){
  const linked=String(p.wb||'').trim();const variants=linked?(byNm.has(linked)?[byNm.get(linked)]:[]):byCode.get(String(p.code))||[];
  items[p.code]=aggregateAvailability(variants.map(stateOf));
 }
 for(const[code,variants]of byCode)if(!Object.hasOwn(items,code))items[code]=aggregateAvailability(variants.map(stateOf));
 const discovered=cards.map(card=>({code:baseCode(card.vendorCode),offerId:card.vendorCode,wb:String(card.nmID),market:'wb',state:stateOf(card).state,name:card.title,image:card.photos?.[0]?.big||card.photos?.[0]?.c516x688}));
 return {checkedAt:stamp(),catalogueVersion:1,discovered,stockCapturedAt:snapshot?.captured_at,items,warning:!fboComplete||!fbsComplete?'Часть остатков WB недоступна; неподтверждённые товары помечены отдельно':null,definition:'Карточка присутствует в активном каталоге WB и есть остаток FBW/FBS; региональные ограничения витрины не проверяются'};
}
export async function refreshMarketAvailability(pool,project,{fetcher=fetch,pause=wait,deferOzon=false}={}){
 const table=tableFor(project),productTable=project==='melori'?'products':'droprise_products';
 const products=(await pool.query(`select data from ${productTable}`)).rows.map(x=>x.data).filter(p=>p?.code&&!p.deletedAt);
 const previous=await read(pool,table,'marketAvailability')||{},result={...previous,version:1};
 const cfg=await read(pool,table,'ozCfg'),tokens=await pool.query(`select value from ${table} where key in ('wbAdKey','wbApiKey')`);
 const snapshot=(await pool.query("select captured_at,payload from app_private.stock_snapshots where project=$1 and marketplace='wb' order by snapshot_day desc limit 1",[project])).rows[0];
 for(const market of ['ozon','wb',...(project==='droprise'?['ym']:[])]){
  if(deferOzon&&market==='ozon')continue;
  const old=previous[market];const sameAccount=market!=='ozon'||old?.accountId===String(cfg?.clientId);
  if(sameAccount&&old?.catalogueVersion===1&&old?.checkedAt&&Date.now()-Date.parse(old.checkedAt)<6*3600000)continue;
  if(old?.nextAttemptAt&&Date.now()<old.nextAttemptAt)continue;
  try{if(market==='ozon'&&String(cfg?.clientId)!==(project==='droprise'?'738786':'2175209'))throw Error('OZON_ACCOUNT_MISMATCH');result[market]=await (market==='ozon'?collectOzonAvailability(cfg,products,{fetcher,pause}):market==='wb'?collectWbAvailability(tokens.rows.map(x=>x.value),products,snapshot,{fetcher,pause,project}):collectYandexProductDiscovery(await read(pool,table,'ymCfg'),{fetcher,pause}));}
  catch(error){result[market]={...(sameAccount?old:{}),items:sameAccount?old?.items||{}:{},error:/^(HTTP_\d+|MISSING_CREDENTIALS|[A-Z_]+)$/.test(error.message)?error.message:'COLLECTION_FAILED',nextAttemptAt:Date.now()+3600000};}
 }
 await save(pool,table,'marketAvailability',result);
 const candidates=Object.entries(result).filter(([market,value])=>['ozon','wb','ym'].includes(market)&&!value.error&&value.catalogueVersion===1&&Date.now()-Date.parse(value.checkedAt)<6*3600000).flatMap(([,value])=>value.discovered||[]);
 const imported=await importMarketplaceProducts(pool,project,candidates);
 await save(pool,table,'marketProductImport',{...imported,checkedAt:stamp()});return result;
}
export function startMarketAvailability(pool){
 // Не запускать фоновые запросы каталога во время закрытия остатков.
 let running=false;const tick=async()=>{if(running)return;running=true;let c;try{c=await pool.connect();if(!(await c.query('select pg_try_advisory_lock(74380922) as locked')).rows[0].locked)return;try{for(const project of ['melori','droprise'])await refreshMarketAvailability(pool,project,{deferOzon:new Date().getUTCHours()===20});}finally{await c.query('select pg_advisory_unlock(74380922)');}}catch{console.error('market_availability_failed');}finally{c?.release();running=false;}};
 void tick();const timer=setInterval(()=>void tick(),15*60000);timer.unref();return()=>clearInterval(timer);
}
