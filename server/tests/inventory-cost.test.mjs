import test from 'node:test';
import assert from 'node:assert/strict';
import {valueLayers,calculateCostDay} from '../inventory-cost.mjs';
test('Остаток покрывается последней и предпоследней приёмкой',()=>{
 const x=valueLayers(70,[{quantity:50,price:1100},{quantity:50,price:1000}]);assert.equal(x.average,75000/70);assert.deepEqual(x.layers.map(x=>x.quantity),[50,20]);
});
test('Неполное покрытие не выдаёт среднюю себестоимость',()=>{const x=valueLayers(70,[{quantity:50,price:1100}]);assert.equal(x.missing,20);assert.equal(x.average,undefined);});
test('Нерублёвая партия не превращается в нулевую стоимость',()=>assert.equal(valueLayers(1,[{quantity:1,price:NaN}]).average,undefined));
test('Историческая дата применяется API внутри filter, текущий остаток не попадает в историю',async()=>{
 const original=globalThis.fetch;let saved;
 const pool={query:async(sql,params)=>{
  if(sql.includes('union all'))return {rows:[{value:{token:'test'}}]};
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
