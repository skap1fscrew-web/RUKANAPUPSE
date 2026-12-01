import test from 'node:test';
import assert from 'node:assert/strict';
import {collectStocks,moscowDay} from '../stock-history.mjs';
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
  if(url.endsWith('/v3/product/list'))return reply({result:body.last_id?{items:[{product_id:2}],total:2,last_id:'b'}:{items:[{product_id:1}],total:2,last_id:'a'}});
  if(url.endsWith('/v3/product/info/list'))return reply({items:[1,2].map(id=>({id,offer_id:`0${id}`,sku:id*10,sources:[],stocks:{stocks:[]}}))});
  return reply({items:[{sku:10,warehouse_id:7,valid_stock_count:0,outbound_pending_delivery:3},{sku:20,warehouse_id:8,valid_stock_count:4}]});
 }});
 assert.equal(calls.filter(x=>x[0].endsWith('/v3/product/list')).length,2);
 assert.equal(result.products[0].offer_id,'01');assert.equal(result.rows[0].valid_stock_count,0);
});
test('Повтор строки Ozon прерывает снимок',async()=>{
 await assert.rejects(collectStocks('ozon',{clientId:'1',apiKey:'test'},{pause:async()=>{},fetcher:async url=>{
  if(url.endsWith('/v3/product/list'))return reply({result:{items:[{product_id:1}],total:1}});
  if(url.endsWith('/v3/product/info/list'))return reply({items:[{id:1,sku:10}]});
  return reply({items:[{sku:10,warehouse_id:1},{sku:10,warehouse_id:1}]});
 }}),/DUPLICATE/);
});
test('Остатки собираются только в 23:59 МСК',async()=>{
 const {isStockClosingTime}=await import('../stock-history.mjs');
 assert.equal(isStockClosingTime(new Date('2026-12-01T20:59:00Z')),true);
 for(const time of ['2026-11-30T22:27:00Z','2026-12-01T06:00:00Z','2026-12-01T20:58:59Z','2026-12-01T21:00:00Z'])assert.equal(isStockClosingTime(new Date(time)),false);
});
