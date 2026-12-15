import test from 'node:test';
import assert from 'node:assert/strict';
import {valueLayers,calculateCostDay,captureOwnWarehouseDay,loadInventoryCostHistory,runInventoryClosingDay,costProducts} from '../inventory-cost.mjs';
import {PGlite} from '@electric-sql/pglite';
test('Для себестоимости берём также архивные коды из каталога Ozon нужного кабинета',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema app_private;
   create table app_private.stock_snapshots(project text,marketplace text,account_id text,snapshot_day date,payload jsonb);
   create table droprise_products(data jsonb);
   create table droprise_settings(key text,value jsonb);
   insert into droprise_settings values ('ozCfg','{"clientId":"738786"}');
   insert into droprise_products values ('{"code":"05532","wb":"42"}'),('{"code":"01111","deletedAt":1}');
   insert into app_private.stock_snapshots values
    ('droprise','ozon','other','2026-12-01','{"products":[{"offer_id":"00001"}]}'),
    ('droprise','ozon','738786','2026-11-30','{"products":[{"offer_id":"05532"},{"offer_id":"04754_A"},{"offer_id":"04754_B"}]}');`);
  assert.deepEqual((await costProducts(db,'droprise')).sort((a,b)=>a.code.localeCompare(b.code)),
    [{code:'04754'},{code:'05532',wb:'42'}]);
 }finally{await db.close();}
});
test('Остаток покрывается последней и предпоследней приёмкой',()=>{
 const x=valueLayers(70,[{quantity:50,price:1100},{quantity:50,price:1000}]);assert.equal(x.average,75000/70);assert.deepEqual(x.layers.map(x=>x.quantity),[50,20]);
});
test('Неполное покрытие не выдаёт среднюю себестоимость',()=>{const x=valueLayers(70,[{quantity:50,price:1100}]);assert.equal(x.missing,20);assert.equal(x.average,undefined);});
test('Нерублёвая партия не превращается в нулевую стоимость',()=>assert.equal(valueLayers(1,[{quantity:1,price:NaN}]).average,undefined));
test('Историческая дата применяется API внутри filter, текущий остаток не попадает в историю',async()=>{
 const original=globalThis.fetch;let saved;
 const pool={query:async(sql,params)=>{
  if(sql.includes("key='msCfg'"))return {rows:[{value:{token:'test'}}]};
  if(sql.startsWith('select data'))return {rows:[{data:{code:'05588'}}]};
  if(sql.startsWith('insert')){saved=JSON.parse(params[1]);return {rows:[]};}
  throw Error('Unexpected query');
 }};
 globalThis.fetch=async input=>{
  const url=new URL(input),path=url.pathname,filter=url.searchParams.get('filter')||'';
  if(path.endsWith('/report/stock/all')){
   const historical=filter.includes('moment=2026-11-29 23:59:59');
   return Response.json({meta:{size:1},rows:[{code:'05588',stock:historical?113:94,inTransit:0,meta:{href:'https://api.moysklad.ru/api/remap/1.2/entity/product/test'}}]});
  }
  if(path.endsWith('/entity/currency'))return Response.json({meta:{size:1},rows:[{code:'643',meta:{href:'rub'}}]});
  if(path.endsWith('/entity/supply'))return Response.json({meta:{size:1},rows:[{id:'receipt',moment:'2026-11-01 10:00:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:1},rows:[{quantity:1000,price:10000,discount:0,assortment:{meta:{href:'https://api.moysklad.ru/api/remap/1.2/entity/product/test'}}}]}}]});
  throw Error('Unexpected request');
 };
 try{await calculateCostDay(pool,'droprise','2026-11-29');assert.equal(saved.stock.ozon['05588'],113);assert.equal(saved.items['05588'].quantity,452);assert.equal(saved.stockMoment,'2026-11-29 23:59:59');}
 finally{globalThis.fetch=original;}
});

test('Ожидание 100 шт. не меняет себестоимость при переходе собственного остатка с 0 на 1',async()=>{
 const original=globalThis.fetch,href='https://api.moysklad.ru/api/remap/1.2/entity/product/waiting-regression';
 const pool={query:async sql=>sql.includes("key='msCfg'")?{rows:[{value:{token:'test'}}]}:{rows:[{data:{code:'05532'}}]}};
 globalThis.fetch=async input=>{
  const url=new URL(input),filter=url.searchParams.get('filter')||'';
  if(url.pathname.endsWith('/report/stock/all')){
   const own=filter.includes('c77ced7f-5a34-11ed-0a80-09e60001cf68'),wb=filter.includes('6569d39d-eafa-11f0-0a80-15ae0081b761'),ozon=filter.includes('26d2d638-3fc7-11f1-0a80-00a7000b2d5e');
   const stock=own?(filter.includes('2026-11-19')?0:1):wb?34:ozon?13:0;
   return Response.json({meta:{size:1},rows:[{code:'05532',stock,inTransit:own?100:0,meta:{href}}]});
  }
  if(url.pathname.endsWith('/entity/currency'))return Response.json({meta:{size:1},rows:[{code:'643',meta:{href:'rub'}}]});
  if(url.pathname.endsWith('/entity/supply'))return Response.json({meta:{size:2},rows:[{id:'recent',moment:'2026-10-01 14:13:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:1},rows:[{quantity:100,price:205906,assortment:{meta:{href}}}]}},{id:'older',moment:'2026-07-11 14:32:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:1},rows:[{quantity:100,price:190114,assortment:{meta:{href}}}]}}]});
  throw Error('Unexpected request');
 };
 try{
  for(const [day,quantity] of [['2026-11-19',47],['2026-11-20',48]]){
   const payload=await calculateCostDay(pool,'droprise',day,{persist:false});
   assert.equal(payload.items['05532'].quantity,quantity);assert.equal(payload.items['05532'].average,2059.06);
   assert.equal(payload.excludedExpectations.own['05532'],100);assert.equal(payload.calculationRevision,3);
  }
 }finally{globalThis.fetch=original;}
});

test('Проведённое перемещение между выбранными складами не добавляет запас повторно; новая приёмка обновляет кэш',async()=>{
 const original=globalThis.fetch,href='https://api.moysklad.ru/api/remap/1.2/entity/product/move-regression';let day='2026-11-20',receiptCalls=0;
 const pool={query:async sql=>sql.includes("key='msCfg'")?{rows:[{value:{token:'test'}}]}:{rows:[{data:{code:'MOVE'}}]}};
 globalThis.fetch=async input=>{
  const url=new URL(input),filter=url.searchParams.get('filter')||'';
  if(url.pathname.endsWith('/report/stock/all')){
   const own=filter.includes('c77ced7f-5a34-11ed-0a80-09e60001cf68'),ozon=filter.includes('26d2d638-3fc7-11f1-0a80-00a7000b2d5e');
   const stock=day==='2026-11-20'?(own?40:ozon?10:0):(own?17:ozon?33:0);
   return Response.json({meta:{size:1},rows:[{code:'MOVE',stock,inTransit:100,meta:{href}}]});
  }
  if(url.pathname.endsWith('/entity/currency'))return Response.json({meta:{size:1},rows:[{code:'643',meta:{href:'rub'}}]});
  if(url.pathname.endsWith('/entity/supply')){receiptCalls++;return Response.json({meta:{size:1},rows:[{id:day,moment:day+' 10:00:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:1},rows:[{quantity:100,price:day==='2026-11-23'?110000:100000,assortment:{meta:{href}}}]}}]});}
  throw Error('Unexpected request');
 };
 try{
  const before=await calculateCostDay(pool,'droprise',day,{persist:false});day='2026-11-21';
  const afterMove=await calculateCostDay(pool,'droprise',day,{persist:false});day='2026-11-23';
  const afterReceipt=await calculateCostDay(pool,'droprise',day,{persist:false});
  assert.equal(before.items.MOVE.quantity,50);assert.equal(afterMove.items.MOVE.quantity,50);
  assert.equal(afterMove.items.MOVE.average,1000);assert.equal(afterReceipt.items.MOVE.average,1100);assert.equal(receiptCalls,3);
 }finally{globalThis.fetch=original;}
});

test('Большая приёмка загружается один раз за расчёт, позиции разных товаров не смешиваются',async()=>{
 const original=globalThis.fetch,base='https://api.moysklad.ru/api/remap/1.2/entity/product/';let positionCalls=0;
 const positions=['A','B'].map((code,i)=>({quantity:10,price:(i+1)*10000,assortment:{meta:{href:base+code}}}));
 const pool={query:async sql=>sql.includes("key='msCfg'")?{rows:[{value:{token:'test'}}]}:{rows:['A','B'].map(code=>({data:{code}}))}};
 globalThis.fetch=async input=>{
  const url=new URL(input),path=url.pathname,filter=url.searchParams.get('filter')||'';
  if(path.endsWith('/report/stock/all'))return Response.json({meta:{size:2},rows:['A','B'].map(code=>({code,stock:filter.includes('c77ced7f-5a34-11ed-0a80-09e60001cf68')?2:0,inTransit:0,meta:{href:base+code}}))});
  if(path.endsWith('/entity/currency'))return Response.json({meta:{size:1},rows:[{code:'643',meta:{href:'rub'}}]});
  if(path.endsWith('/entity/supply'))return Response.json({meta:{size:1},rows:[{id:'large',moment:'2026-11-01 10:00:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:2},rows:[]}}]});
  if(path.endsWith('/entity/supply/large/positions')){positionCalls++;return Response.json({meta:{size:2},rows:positions});}
  throw Error('Unexpected request');
 };
 try{const x=await calculateCostDay(pool,'droprise','2026-11-22',{persist:false});assert.equal(x.items.A.average,100);assert.equal(x.items.B.average,200);assert.equal(positionCalls,1);}finally{globalThis.fetch=original;}
});

test('Отрицательный размер не стирает количество остальных размеров модели',async()=>{
 const original=globalThis.fetch,base='https://api.moysklad.ru/api/remap/1.2/entity/product/';
 const pool={query:async sql=>sql.includes("key='msCfg'")?{rows:[{value:{token:'test'}}]}:{rows:[{data:{code:'SIZES'}}]}};
 globalThis.fetch=async input=>{
  const url=new URL(input),path=url.pathname,filter=url.searchParams.get('filter')||'';
  if(path.endsWith('/report/stock/all'))return Response.json({meta:{size:2},rows:[['positive',3],['negative',-1]].map(([size,n])=>({code:'SIZES_'+size,stock:filter.includes('bbe5af03-3f62-11ef-0a80-0c8d000a772e')?n:0,inTransit:0,meta:{href:base+size}}))});
  if(path.endsWith('/entity/currency'))return Response.json({meta:{size:1},rows:[{code:'643',meta:{href:'rub'}}]});
  if(path.endsWith('/entity/supply'))return Response.json({meta:{size:1},rows:[{id:'size-receipt',moment:'2026-11-01 10:00:00',rate:{currency:{meta:{href:'rub'}}},positions:{meta:{size:1},rows:[{quantity:10,price:10000,assortment:{meta:{href:base+'positive'}}}]}}]});
  throw Error('Unexpected request');
 };
 try{const x=await calculateCostDay(pool,'melori','2026-11-22',{persist:false});assert.equal(x.items.SIZES.quantity,2);assert.equal(x.items.SIZES.average,null);assert.equal(x.items.SIZES.reason,'Отрицательный учётный остаток');}finally{globalThis.fetch=original;}
});
test('Свой склад за 2 декабря виден в РНП при отсутствии себестоимости и снимка Ozon',async()=>{
 let row;
 const pool={async query(sql,params){
  if(sql.includes("key='msCfg'"))return {rows:[{value:{token:'test'}}]};
  if(sql.startsWith('insert')){
   assert.match(sql,/insert into droprise_settings/);
   row={key:params[0],value:JSON.parse(params[1])};
  }
  return {rows:[row]};
 }};
 const options={now:new Date('2026-12-02T21:10:00Z'),fetcher:async url=>{
  assert.match(new URL(url).searchParams.get('filter'),/moment=2026-12-02 23:59:59;store=.*c77ced7f-5a34-11ed-0a80-09e60001cf68/);
  return Response.json({meta:{size:2},rows:[{code:'06264',stock:40,inTransit:12},{code:'00000',stock:0}]});
 }};
 await captureOwnWarehouseDay(pool,'droprise','2026-12-02',options);
 const r=await loadInventoryCostHistory(pool,'droprise','2026-12-02','2026-12-02');
 const day=r.days['2026-12-02'];
 assert.deepEqual(day.ownWarehouse.items,{'06264':40,'00000':0});
 assert.equal(day.ownWarehouse.capturedAt,'2026-12-02T23:59:59+03:00');
 assert.equal(day.items,undefined);
 assert.equal(day.direct,undefined);
 assert.deepEqual((await loadInventoryCostHistory(pool,'melori','2026-12-02','2026-12-02')).days,{});
 await assert.rejects(captureOwnWarehouseDay(pool,'droprise','2026-12-03',options),/MS_STOCK_DAY_NOT_CLOSED/);
});
test('Отсутствие снимка Дропрайс не пропускает расчёт Мелори',async()=>{
 const calls=[];
 const pool={connect:async()=>({release(){},query:async sql=>({rows:sql.includes('try_advisory')?[{locked:true}]:[]})})};
 await runInventoryClosingDay(pool,'2026-12-02',{
  capture:async (_pool,project)=>calls.push('stock:'+project),
  calculate:async (_pool,project)=>{calls.push('cost:'+project);if(project==='droprise')throw Error('DIRECT_STOCK_SNAPSHOT_MISSING');},
  logger:{warn(){},error(){}},
 });
 assert.deepEqual(calls,['stock:droprise','stock:melori','cost:droprise','cost:melori']);
});
