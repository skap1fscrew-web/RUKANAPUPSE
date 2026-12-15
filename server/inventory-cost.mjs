import {moscowDay,ozonBackupStart} from './stock-history.mjs';
import {DIRECT_STOCK_FROM,directQuantities} from './direct-stock.mjs';
const BASE='https://api.moysklad.ru/api/remap/1.2';
const STORES={
 droprise:{own:'c77ced7f-5a34-11ed-0a80-09e60001cf68',ozon:'26d2d638-3fc7-11f1-0a80-00a7000b2d5e',wb:'6569d39d-eafa-11f0-0a80-15ae0081b761',ym:'7b7f3027-fb26-11ed-0a80-0db00000d836'},
 melori:{own:'bbe5af03-3f62-11ef-0a80-0c8d000a772e',ozon:'f8ebad46-dc3d-11f1-0a80-19b00054fd72',wb:'e8f5d46a-b137-11f1-0a80-0d3a0021cdf3'}
};
const identity=x=>x?.split('?')[0];
const layerCache=new Map();
const settingsTable=project=>project==='melori'?'settings':'droprise_settings';
const ownSource='Исторический остаток собственного склада МойСклад на конец дня';
const endOfDay=day=>day+' 23:59:59';
export function valueLayers(quantity,layers){
 let remaining=quantity,total=0;const used=[];
 for(const layer of layers){if(remaining<=0)break;const n=Math.min(remaining,layer.quantity);if(n<=0)continue;if(!Number.isFinite(layer.price)||layer.price<0)return {quantity,reason:'Валюта или цена приёмки не поддерживается'};total+=n*layer.price;remaining-=n;used.push({...layer,quantity:n});}
 return remaining>0?{quantity,missing:remaining,reason:'Не хватает проведённых приёмок'}:{quantity,average:quantity>0?total/quantity:null,layers:used};
}
async function moyskladReader(pool,fetcher){
 const configs=(await pool.query("select value from settings where key='msCfg' union all select value from droprise_settings where key='msCfg'")).rows;
 const token=configs.find(x=>x.value?.token)?.value.token;if(!token)throw Error('MS_NO_TOKEN');
 const call=async(path,params={})=>{for(let attempt=0;attempt<4;attempt++){const r=await fetcher(BASE+path+'?'+new URLSearchParams(params),{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(60000)});if((r.status===429||r.status>=500)&&attempt<3){await new Promise(r=>setTimeout(r,2000*(attempt+1)));continue;}if(!r.ok)throw Error('MS_HTTP_'+r.status);return r.json();}throw Error('MS_RETRY');};
 const receiptPositions=new Map();
 const pages=async(path,params={})=>{const cacheable=/^\/entity\/supply\/[^/]+\/positions$/.test(path);if(cacheable&&receiptPositions.has(path))return receiptPositions.get(path);const rows=[];for(let offset=0;;){const d=await call(path,{...params,limit:1000,offset});if(!Array.isArray(d.rows)||!Number.isSafeInteger(d.meta?.size)||d.meta.size<0)throw Error('MS_ROWS');rows.push(...d.rows);offset+=d.rows.length;if(offset>=d.meta.size){if(cacheable)receiptPositions.set(path,rows);return rows;}if(!d.rows.length)throw Error('MS_INCOMPLETE');}};
 return {call,pages};
}

function warehouseRows(pages,store,moment,{nonEmpty=false}={}){
 return pages('/report/stock/all',{filter:`moment=${moment};store=${BASE}/entity/store/${store};quantityMode=all${nonEmpty?';stockMode=nonEmpty':''}`});
}

export async function captureOwnWarehouseDay(pool,project,day,{fetcher=fetch,now=new Date()}={}){
 const storeId=STORES[project]?.own;
 if(!storeId)throw Error('PROJECT');
 const time=Date.parse(day);
 if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==day||day>=moscowDay(now))throw Error('MS_STOCK_DAY_NOT_CLOSED');
 const stockMoment=endOfDay(day);
 const {pages}=await moyskladReader(pool,fetcher);
 const rows=await warehouseRows(pages,storeId,stockMoment);
 const items=new Map();
 for(const row of rows){
  const code=String(row.code||'').split('_')[0];
  if(!code)continue;
  const quantity=Number(row.stock);
  if(row.stock==null||row.stock===''||!Number.isFinite(quantity))throw Error('MS_QUANTITY');
  items.set(code,(items.get(code)||0)+quantity);
 }
 const payload={version:1,day,storeId,stockMoment,recordedAt:new Date().toISOString(),source:ownSource,items:Object.fromEntries(items)};
 await pool.query(`insert into ${settingsTable(project)}(key,value) values($1,$2::jsonb) on conflict(key) do nothing`,['ownStockDay:'+day,JSON.stringify(payload)]);
 return payload;
}

export async function loadInventoryCostHistory(pool,project,from,to){
 const rows=(await pool.query(`select key,value from ${settingsTable(project)}
  where key between $1 and $2 or key between $3 and $4`,['inventoryCost:'+from,'inventoryCost:'+to,'ownStockDay:'+from,'ownStockDay:'+to])).rows;
 const days={};
 for(const {key,value} of rows){
  if(key!=='inventoryCost:'+value?.day||value.version!==2||(value.day>=DIRECT_STOCK_FROM&&!value.direct))continue;
  days[value.day]={...value};
 }
 for(const {key,value} of rows){
  if(key!=='ownStockDay:'+value?.day||value.version!==1||value.storeId!==STORES[project].own||value.stockMoment!==endOfDay(value.day))continue;
  const day=days[value.day]??={day:value.day};
  day.ownWarehouse={items:value.items,capturedAt:value.stockMoment.replace(' ','T')+'+03:00',source:value.source};
 }
 return {days};
}

export async function costProducts(pool,project){
 if(!Object.hasOwn(STORES,project))throw Error('PROJECT');
 const table=settingsTable(project);
 // Продажи остаются в истории Ozon и после удаления карточки из рабочего каталога.
 // Из снимка берём только коды. Остатки и цены по-прежнему нужны на расчётную дату.
 const {rows}=await pool.query(`select data, false as ozon_only from ${project==='melori'?'products':'droprise_products'}
  union all
  select distinct jsonb_build_object('code',split_part(product->>'offer_id','_',1)), true
  from (
   select payload->'products' as products from app_private.stock_snapshots
   where project=$1 and marketplace='ozon'
    and account_id=(select value->>'clientId' from ${table} where key='ozCfg')
   order by snapshot_day desc limit 1
  ) catalogue cross join lateral jsonb_array_elements(catalogue.products) product
  where split_part(product->>'offer_id','_',1) ~ '^[0-9]+$'`,[project]);
 const products=rows.filter(row=>!row.ozon_only&&row.data?.code&&!row.data.deletedAt).map(row=>row.data);
 const known=new Set(products.map(product=>String(product.code)));
 for(const {data,ozon_only} of rows)if(ozon_only&&!known.has(data.code))products.push(data);
 return products;
}

export async function calculateCostDay(pool,project,day,{persist=true,onProgress=()=>{}}={}){
 const table=settingsTable(project),stores=STORES[project];if(!stores)throw Error('PROJECT');
 const direct=day>=DIRECT_STOCK_FROM;
 let snapshots,ym;
 if(direct){
  const rows=(await pool.query('select marketplace,captured_at,payload from app_private.stock_snapshots where project=$1 and snapshot_day=$2',[project,day])).rows;
  snapshots=Object.fromEntries(rows.filter(snapshot=>{
   const earliest=snapshot.marketplace==='ozon'&&snapshot.payload.source==='v1/analytics/stocks'?ozonBackupStart(day):day+'T20:59:00Z';
   return Date.parse(snapshot.captured_at)>=Date.parse(earliest)&&moscowDay(new Date(snapshot.captured_at))===day;
  }).map(snapshot=>[snapshot.marketplace,snapshot]));
  ym=project==='droprise'?(await pool.query("select value from droprise_settings where key=$1",['directYmStock:'+day])).rows[0]?.value:null;
  const ymTime=Date.parse(ym?.capturedAt);
  if(!snapshots.wb||!snapshots.ozon||(project==='droprise'&&!(ymTime>=Date.parse(day+'T20:59:00Z')&&ymTime<Date.parse(day+'T21:00:00Z'))))throw Error('DIRECT_STOCK_SNAPSHOT_MISSING');
 }
 const {call,pages}=await moyskladReader(pool,fetch);
 const products=await costProducts(pool,project);
 const codes=new Set(products.map(x=>String(x.code))),byCode={},ids={},stock={},excludedExpectations={};
 const sourceStock=direct?directQuantities(products,snapshots,ym):null;
 const moment=day===moscowDay()?new Date(Date.now()+3*3600000).toISOString().slice(0,19).replace('T',' '):endOfDay(day);
 for(const [kind,id] of Object.entries(stores)){
  if(direct&&kind!=='own'){stock[kind]=sourceStock[kind];continue;}
  stock[kind]={};excludedExpectations[kind]={};const rows=await warehouseRows(pages,id,moment,{nonEmpty:!direct});
  // inTransit в отчёте МС — ожидание будущего прихода, а не подтверждённая перевозка.
  // Проведённое внутреннее перемещение уже находится в stock склада назначения.
  for(const row of rows){const code=String(row.code||'').split('_')[0];if(!codes.has(code))continue;const qty=Number(row.stock),expected=Number(row.inTransit||0);if(!Number.isFinite(qty)||!Number.isFinite(expected))throw Error('MS_QUANTITY');stock[kind][code]=(stock[kind][code]||0)+qty;
   if(expected)excludedExpectations[kind][code]=(excludedExpectations[kind][code]||0)+expected;
   const key=identity(row.meta?.href);if(!key)continue;const entry=ids[key]||(ids[key]={code,quantity:0});entry.quantity+=qty;
  }
 }
 onProgress({phase:'stocks',assortments:Object.keys(ids).length});
 const currencies=await pages('/entity/currency');const rubles=new Set(currencies.filter(x=>String(x.code)==='643'||x.isoCode==='RUB').map(x=>identity(x.meta.href)));
 const directTotals=direct?Object.fromEntries([...codes].map(code=>[code,Object.values(stock).reduce((sum,map)=>sum+Number(map?.[code]||0),0)])):null;
 const directLayers={};
 let processed=0;
 for(const [href,item] of Object.entries(ids)){
  if(++processed%25===0)onProgress({phase:'receipts',processed,assortments:Object.keys(ids).length});
  if(direct)item.quantity=directTotals[item.code];
  if(!(item.quantity>0)){
   if(item.quantity<0){const group=byCode[item.code]||(byCode[item.code]={quantity:0,total:0,layers:[],uncertain:true});group.quantity=direct?item.quantity:group.quantity+item.quantity;group.reason='Отрицательный учётный остаток';}
   continue;
  }
  const cache=layerCache.get(project+':'+href);
  const cached=cache?.through>=moment?cache.layers.filter(x=>x.moment<=moment):[];
  const reusable=cached.reduce((sum,x)=>sum+x.quantity,0)>=item.quantity;
  const layers=reusable?cached:[];let covered=reusable?item.quantity:0;
  for(let offset=0;covered<item.quantity;){
   const receipts=await call('/entity/supply',{filter:`applicable=true;store=${BASE}/entity/store/${stores.own};moment<=${moment};assortment=${href}`,expand:'positions',order:'moment,desc;id,desc',limit:50,offset});
   if(!Array.isArray(receipts.rows))throw Error('MS_RECEIPTS');
   for(const receipt of receipts.rows){const positions=receipt.positions?.rows?.length===receipt.positions?.meta?.size?receipt.positions.rows:await pages(`/entity/supply/${receipt.id}/positions`);
    for(const pos of positions)if(identity(pos.assortment?.meta?.href)===href&&pos.quantity>0){const price=rubles.has(identity(receipt.rate?.currency?.meta?.href))?Number(pos.price)*(1-Number(pos.discount||0)/100)/100:NaN;layers.push({quantity:Number(pos.quantity),price,receipt:receipt.id,moment:receipt.moment});covered+=Number(pos.quantity);}
   }
   offset+=receipts.rows.length;if(offset>=receipts.meta.size)break;if(!receipts.rows.length)throw Error('MS_RECEIPTS_INCOMPLETE');
  }
  if(!reusable)layerCache.set(project+':'+href,{through:moment,layers});
  if(direct){(directLayers[item.code]||=([])).push(...layers);continue;}
  const result=valueLayers(item.quantity,layers);const group=byCode[item.code]||(byCode[item.code]={quantity:0,total:0,layers:[],uncertain:true});group.layers ||= [];group.total ||= 0;group.quantity+=item.quantity;if(result.average==null){group.reason=result.reason;group.missing=(group.missing||0)+(result.missing||0);}else{group.total+=result.average*item.quantity;group.layers.push(...result.layers);}
 }
 if(direct)for(const [code,quantity] of Object.entries(directTotals))if(quantity>0){const layers=(directLayers[code]||[]).sort((a,b)=>b.moment.localeCompare(a.moment)||b.receipt.localeCompare(a.receipt));byCode[code]={...valueLayers(quantity,layers),uncertain:true};}
 if(!direct)for(const [code,item] of Object.entries(byCode)){item.average=item.reason?null:item.total/item.quantity;delete item.total;}
 const payload={version:2,calculationRevision:3,day,direct,stockMoment:moment,calculatedAt:new Date().toISOString(),source:direct?'Прямые снимки API WB, Ozon и ЯМ; физический склад и приёмки — МойСклад. Ожидания МС исключены. Себестоимость предварительная: перевозки до приёмки площадкой требуют отдельного подтверждения':'МойСклад: исторический учётный остаток выбранных складов без ожиданий; проведённые перемещения уже учтены в остатках складов назначения; проведённые приёмки основного склада от новых к старым',uncertain:true,stock,excludedExpectations,items:byCode};
 if(direct&&Date.parse(snapshots.ozon.captured_at)<Date.parse(day+'T20:59:00Z')){
  const timestamp=new Date(snapshots.ozon.captured_at);
  payload.source+=' Использован резервный снимок Ozon на '+timestamp.toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК.';
  payload.ozonCapturedAt=timestamp.toISOString();
 }
 if(!persist)return payload;
 await pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,['inventoryCost:'+day,JSON.stringify(payload)]);
 return {project,day,calculated:Object.values(byCode).filter(x=>x.average!=null).length,missing:Object.values(byCode).filter(x=>x.reason).length};
}

export async function runInventoryClosingDay(pool,day,{logger=console,capture=captureOwnWarehouseDay,calculate=calculateCostDay}={}){
 const connection=await pool.connect();
 const handle=async(name,project,job)=>{
  try {return await job();}
  catch(error){
   const code=error.name==='TimeoutError'?'MS_TIMEOUT':/^[A-Z_\d]+$/.test(error.message)?error.message:'FAILED';
   if(code==='DIRECT_STOCK_SNAPSHOT_MISSING')logger.warn(name,{project,day,code});
   else logger.error(name,{project,day,code});
   const stateKey={inventory_cost_failed:'inventoryCostFailure',own_stock_history_failed:'ownStockFailure'}[name];
   if(stateKey)try{
    await connection.query(`insert into ${settingsTable(project)}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,
     [stateKey,JSON.stringify({day,code})]);
   }catch{logger.error('inventory_failure_record_failed',{project,day});}
   return null;
  }
 };
 try{
  if(!(await connection.query('select pg_try_advisory_lock(74380924) as locked')).rows[0].locked)return;
  try{
   const projects=['droprise','melori'];
   const state=await Promise.all(projects.map(project=>handle('inventory_history_lookup_failed',project,async()=>{
    const table=settingsTable(project);
    const data=(await connection.query(`select key, value from ${table} where key=any($1)`,[['ownStockDay:'+day,'inventoryCost:'+day]])).rows;
    const cost=data.find(row=>row.key==='inventoryCost:'+day)?.value;
    return {project,own: data.some(row=>row.key==='ownStockDay:'+day),complete:cost?.version===2&&(day<DIRECT_STOCK_FROM||cost.direct===true)};
   })));
   for(const item of state){
    if(item&&!item.complete&&!item.own)await handle('own_stock_history_failed',item.project,()=>capture(pool,item.project,day));
   }
   for(const item of state){
    if(item&&!item.complete)await handle('inventory_cost_failed',item.project,()=>calculate(pool,item.project,day));
   }
  }finally{await connection.query('select pg_advisory_unlock(74380924)');}
 }finally{connection.release();}
}

export function startInventoryHistory(pool,{enabled=true,logger=console}={}){
 if(!enabled)return ()=>{};
 let running=false;
 const tick=async()=>{
  if(running)return;
  running=true;
  const day=moscowDay(new Date(Date.now()-86400000));
  try{await runInventoryClosingDay(pool,day,{logger});}
  catch{logger.error('inventory_history_failed',{day});}
  finally{running=false;}
 };
 void tick();
 const timer=setInterval(()=>void tick(),300000);
 timer.unref();
 return ()=>clearInterval(timer);
}
