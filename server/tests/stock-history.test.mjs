import test from 'node:test';
import assert from 'node:assert/strict';
import {collectStocks,moscowDay,runStockHistory} from '../stock-history.mjs';
const reply=x=>Response.json(x);
test('Дата снимка определяется по Москве',()=>assert.equal(moscowDay(new Date('2026-11-30T21:30:00Z')),'2026-12-01'));
test('WB сохраняет нулевые остатки и отдельные склады без агрегации',async()=>{
 const rows=[{nmId:1,warehouseId:3,quantity:0},{nmId:1,warehouseId:4,quantity:5}];
 const result=await collectStocks('wb',{apiKey:'test'},{fetcher:async()=>reply({data:{items:rows}})});
 assert.deepEqual(result.rows,rows);
});
test('Отсутствующий ответ WB не превращается в нулевые остатки',async()=>{
 await assert.rejects(collectStocks('wb',{apiKey:'test'},{fetcher:async()=>reply({})}),/INVALID_RESPONSE/);
});
test('Ozon проходит каталог по курсору, сохраняет offer_id и статусы по складам',async()=>{
 const calls=[];
 const result=await collectStocks('ozon',{clientId:'1',apiKey:'test'},{pause:async()=>{},fetcher:async(url,options)=>{
  const body=JSON.parse(options.body);calls.push([url,body]);
  if(url.endsWith('/v3/product/list'))return reply({result:body.last_id?{items:[{product_id:2}],total_items:2,last_id:'b'}:{items:[{product_id:1}],total_items:2,last_id:'a'}});
  if(url.endsWith('/v3/product/info/list'))return reply({items:[1,2].map(id=>({id,offer_id:`0${id}`,sku:id*10,sources:[],stocks:{stocks:[]},
   name:`Товар ${id}`,primary_image:[`https://cdn1.ozone.ru/${id}.jpg`]}))});
  return reply({items:[{sku:10,warehouse_id:7,valid_stock_count:0,outbound_pending_delivery:3},{sku:20,warehouse_id:8,valid_stock_count:4}]});
 }});
 assert.equal(calls.filter(x=>x[0].endsWith('/v3/product/list')).length,2);
 assert.equal(result.products[0].offer_id,'01');assert.equal(result.rows[0].valid_stock_count,0);
 assert.equal(result.products[0].name,'Товар 1');assert.equal(result.products[0].image,'https://cdn1.ozone.ru/1.jpg');
});
test('Повтор строки Ozon прерывает снимок',async()=>{
 await assert.rejects(collectStocks('ozon',{clientId:'1',apiKey:'test'},{pause:async()=>{},fetcher:async url=>{
  if(url.endsWith('/v3/product/list'))return reply({result:{items:[{product_id:1}],total:1}});
  if(url.endsWith('/v3/product/info/list'))return reply({items:[{id:1,sku:10}]});
  return reply({items:[{sku:10,warehouse_id:1},{sku:10,warehouse_id:1}]});
 }}),/DUPLICATE/);
});
test('Финальное окно остатков — 23:59 МСК',async()=>{
 const {isStockClosingTime}=await import('../stock-history.mjs');
 assert.equal(isStockClosingTime(new Date('2026-12-01T20:59:00Z')),true);
 for(const time of ['2026-11-30T22:27:00Z','2026-12-01T06:00:00Z','2026-12-01T20:58:59Z','2026-12-01T21:00:00Z'])assert.equal(isStockClosingTime(new Date(time)),false);
});
test('Ozon сохраняет наиболее поздний успешный снимок при сбое в 23:59',async()=>{
 const captured=new Map();
 const connection={release(){},async query(sql,params){
  if(sql.includes('try_advisory'))return {rows:[{locked:true}]};
  if(sql.includes('from app_private.stock_snapshots')){
   const [project,market,,from]=params;
   return {rowCount:Number(captured.get(project+':'+market)>=new Date(from))};
  }
  if(sql.includes('from public.'))return {rows:[
   {key:'wbApiKey',value:'test'},
   {key:'ozCfg',value:{clientId:sql.includes('droprise')?'droprise':'melori',apiKey:'test'}},
  ]};
  if(sql.startsWith('insert into app_private.stock_snapshot_attempts'))return {rows:[{id:params.join(':')}]};
  if(sql.startsWith('insert into app_private.stock_snapshots')){
   const [project,market,,,,time, ,from]=params,key=project+':'+market;
   if(!captured.has(key)||captured.get(key)<new Date(from))captured.set(key,time);
  }
  return {rows:[]};
 }};
 const pool={connect:async()=>connection};
 const take=async (time)=>runStockHistory(pool,{
  clock:()=>new Date('2026-12-05T'+time+'Z'),logger:{info(){},error(){}},
  collector:async (market,cfg)=>{
   if(time.startsWith('20:59')&&cfg.clientId==='droprise')throw Error('HTTP_500');
   return {rows:[]};
  },
 });
 for(const minute of ['00','10','20','30','40']){
  await take('20:'+minute+':00');
  assert.equal(captured.get('droprise:ozon').toISOString(),'2026-12-05T20:'+minute+':00.000Z');
 }
 assert.deepEqual([...captured.keys()].sort(),['droprise:ozon','melori:ozon']);
 await take('20:50:00');
 await take('20:56:00');
 await take('20:59:00');
 assert.equal(captured.get('droprise:ozon').toISOString(),'2026-12-05T20:56:00.000Z');
 assert.equal(captured.get('melori:ozon').toISOString(),'2026-12-05T20:59:00.000Z');
 assert.equal(captured.get('droprise:wb').toISOString(),'2026-12-05T20:59:00.000Z');
});
test('Медленный кабинет не блокирует другие, его ответ после полуночи отклоняется',async()=>{
 let now=new Date('2026-12-02T20:59:01Z');
 let finishSlow,started;
 const slow=new Promise(resolve=>{finishSlow=resolve;});
 const othersSaved=new Promise(resolve=>{started=resolve;});
 const calls=[],writes=[],errors=[];
 const connection={release(){},async query(sql,params){
  if(sql.includes('try_advisory'))return {rows:[{locked:true}]};
  if(sql.includes('from app_private.stock_snapshots'))return {rowCount:0};
  if(sql.includes('from public.'))return {rows:[
   {key:'wbApiKey',value:sql.includes('droprise')?'droprise':'melori'},
   {key:'ozCfg',value:{clientId:sql.includes('droprise')?'droprise':'melori',apiKey:'test'}}
  ]};
  if(sql.startsWith('insert into app_private.stock_snapshot_attempts'))return {rows:[{id:params.join(':')}]};
  if(sql.startsWith('insert into app_private.stock_snapshots')){
   writes.push(params);
   if(writes.length===3)started();
  }
  if(sql.includes("set status='error'"))errors.push(params);
  return {rows:[]};
 }};
 const pool={connect:async()=>connection};
 const run=runStockHistory(pool,{clock:()=>now,logger:{info(){},error(){}},collector:async (market,cfg)=>{
  const project=cfg.clientId||cfg.apiKey;
  calls.push([project,market]);
  if(project==='droprise'&&market==='ozon')await slow;
  return {rows:[]};
 }});
 await othersSaved;
 assert.equal(calls.length,4);
 assert.deepEqual(writes.map(([project,market])=>[project,market]).sort(),[['droprise','wb'],['melori','ozon'],['melori','wb']]);
 now=new Date('2026-12-02T21:00:01Z');
 finishSlow();
 await run;
 assert.deepEqual(errors,[['droprise:ozon:2026-12-02','STOCK_DAY_ENDED']]);
 assert.equal(writes.length,3);
 assert.ok(writes.every(row=>row[5].toISOString()==='2026-12-02T20:59:01.000Z'));
});

test('Ozon учитывает Retry-After больше минуты и увеличивает паузу после повторного ограничения',async()=>{
 const waits=[];
 await assert.rejects(collectStocks('ozon',{},{
  pause:async ms=>waits.push(ms),
  fetcher:async()=>new Response(null,{status:429,headers:{'retry-after':waits.length?'1':'85'}})
 }),/HTTP_429/);
 assert.deepEqual(waits,[85000,40000]);
});
test('Ozon: сбой аналитики сохраняет каталог только при явном разрешении частичного ответа',async()=>{
 const fetcher=async url=>{
  if(url.endsWith('/v3/product/list'))return reply({result:{items:[{product_id:1}],total:1}});
  if(url.endsWith('/v3/product/info/list'))return reply({items:[{id:1,offer_id:'001',sku:10,stocks:{stocks:[{source:'fbo',present:7,reserved:2}]}}]});
  return new Response('{}',{status:429});
 };
 const options={fetcher,pause:async()=>{}};
 await assert.rejects(collectStocks('ozon',{clientId:'1',apiKey:'test'},options),/HTTP_429/);
 const result=await collectStocks('ozon',{clientId:'1',apiKey:'test'},{...options,allowPartialAnalytics:true});
 assert.equal(result.analyticsComplete,false);
 assert.equal(result.analyticsError,'HTTP_429');
 assert.deepEqual(result.rows,[]);
 assert.equal(result.products[0].stocks.stocks[0].present,7);
});
test('Ozon в 23:59 успевает повторить запрос после двух 429 и 500',async()=>{
 const waits=[],statuses=[429,429,500];
 const result=await collectStocks('ozon',{}, {closing:true,startDelayMs:3000,pause:async ms=>waits.push(ms),
  fetcher:async()=>statuses.length?new Response(null,{status:statuses.shift()}):reply({result:{total:0,items:[]}})});
 assert.deepEqual(waits,[3000,7000,12000,10000]);
 assert.equal(result.analyticsComplete,true);
});
test('Ozon не обходит Retry-After при завершении дня и сообщает этап',async()=>{
 const ctrl=new AbortController(),waits=[];
 await assert.rejects(collectStocks('ozon',{}, {closing:true,signal:ctrl.signal,
  pause:async ms=>{waits.push(ms);ctrl.abort();ctrl.signal.throwIfAborted();},
  fetcher:async()=>new Response(null,{status:429,headers:{'retry-after':'90'}})}),
  {message:'HTTP_429',stockStage:'CATALOGUE'});
 assert.deepEqual(waits,[90000]);
});
