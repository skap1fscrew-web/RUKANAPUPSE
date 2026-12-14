import test from 'node:test';
import assert from 'node:assert/strict';
import {buyerLines,buyerDay,buyerPriceTick,buyerOrderDay} from '../buyer-price-history.mjs';
const posting=(quantity=2,customer_price=100.25,currency='RUB')=>({posting_number:'a',products:[{sku:1,offer_id:'05589_XL',quantity}],financial_data:{products:[{product_id:1,customer_price,customer_currency_code:currency}]}});
test('Поддерживаются цена FBO числом и цена FBS объектом; валюта проверяется',()=>{
 assert.equal(buyerLines(posting())[0].cents,10025);
 assert.equal(buyerLines(posting(1,{amount:'42.50',currency:'RUB'}))[0].cents,4250);
 assert.equal(buyerLines(posting(1,100,'BYN'))[0].cents,null);
 assert.equal(buyerLines(posting(1,null))[0].cents,null);
 assert.equal(buyerLines(posting(1,0))[0].cents,0);
});
test('Средняя цена считается по единицам FBO+FBS, суммы хранятся в копейках',()=>{
 const result=buyerDay([{schema:'fbo',number:'1',lines:buyerLines(posting(2,100.25))},{schema:'fbs',number:'2',lines:buyerLines(posting(1,{amount:'200.50',currency:'RUB'}))}],{day:'2026-12-01'});
 const x=result.items['05589'];assert.equal(x.units,3);assert.equal(x.sumCents,40100);assert.equal(x.sellerSumCents,null);assert.equal(x.priceAfter,401/3);assert.deepEqual(x.schemas,{fbo:2,fbs:1});
});
test('Неполная цена не выдаётся за среднюю по всем заказам',()=>{
 const x=buyerDay([{schema:'fbo',number:'1',lines:buyerLines(posting(2,100))},{schema:'fbs',number:'2',lines:buyerLines(posting(1,null))}]).items['05589'];assert.equal(x.priceAfter,null);assert.equal(x.pricedUnits,2);assert.equal(x.units,3);
});
test('Повтор отправления и дубли финансовых строк отклоняются',()=>{
 const row={schema:'fbo',number:'1',lines:buyerLines(posting())};assert.throws(()=>buyerDay([row,row]),/DUPLICATE/);
 const po=posting();po.financial_data.products.push(po.financial_data.products[0]);assert.throws(()=>buyerLines(po),/DUPLICATE/);
});
test('Очередь переживает остановку между загрузкой и записью дня, подробный запрос не повторяется',async()=>{
 const today=new Date(Date.now()+3*3600000).toISOString().slice(0,10),values=new Map(),calls=[];
 const pool={query:async(sql,params)=>{
  if(sql.includes("key='ozCfg'"))return {rows:[{value:{clientId:'1',apiKey:'test'}}]};
  if(sql.includes("key='ozSum'"))return {rows:[{value:values.get('ozSum')||{}}]};
  if(sql.startsWith('insert into droprise_settings')){values.set('ozSum',JSON.parse(params[0]));return {rows:[]};}
  if(sql.startsWith('select payload as value'))return {rows:values.has(params[1])?[{value:structuredClone(values.get(params[1]))}]:[]};
  if(sql.startsWith('select key,payload'))return {rows:[...values.entries()].filter(([k])=>k.startsWith('ozBuyerDay:')).map(([key,value])=>({key,value:structuredClone(value)}))};
  if(sql.startsWith('insert')){values.set(params[1],JSON.parse(params[2]));return {rows:[]};}throw Error(sql);
 }};
 const po={...posting(),created_at:today+'T08:00:00Z',status:'delivered'};po.products[0].price='200';
 const fetcher=async(url)=>{calls.push(url);return Response.json(url.endsWith('/get')?{result:po}:url.includes('/fbo/list')?{postings:[po],has_next:false}:{result:{postings:[],has_next:false}});};
 await buyerPriceTick(pool,'droprise',{fetcher,pause:async()=>{},maxRequests:3});assert.equal(values.get('ozBuyerSync').index,1);
 values.get('ozBuyerSync').nextAt=0;
 await buyerPriceTick(pool,'droprise',{fetcher,pause:async()=>{},maxRequests:1});
 assert.equal(values.get('ozBuyerDay:'+today).items['05589'].priceAfter,100.25);
 assert.equal(values.get('ozBuyerDay:'+today).items['05589'].sellerSumCents,40000);
 assert.equal(calls.filter(x=>x.endsWith('/get')).length,1);
 assert.deepEqual(values.get('ozSum').dailyProducts[today]['05589'],{orders:2,orderSum:400});
});

test('Свежие заказы и суммы берутся из того же набора отправлений, без подстановки цены покупателя',()=>{
 const po=posting(3,10);po.products[0].price='100.25';po.products[0].name='Товар';
 const result=buyerOrderDay([{lines:buyerLines(po)}]);
 assert.deepEqual(result.dailyProducts['05589'],{orders:3,orderSum:300.75});
 assert.equal(result.orders.sum,300.75);assert.equal(result.orders.n,3);
 assert.equal(buyerOrderDay([{lines:buyerLines(posting())}]),null);
});
