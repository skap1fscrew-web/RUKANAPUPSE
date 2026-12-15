import test from 'node:test';
import assert from 'node:assert/strict';
import {buyerLines,buyerDay,buyerPriceTick,buyerOrderDay,withSellerAmounts} from '../buyer-price-history.mjs';
const posting=(quantity=2,customer_price=100.25,currency='RUB')=>({posting_number:'a',products:[{sku:1,offer_id:'05589_XL',quantity}],financial_data:{products:[{product_id:1,customer_price,customer_currency_code:currency}]}});
test('Дозагрузка затрагивает только пропуск в том же кабинете, дне и составе заказов',()=>{
 const item={units:1,schemas:{fbo:1},complete:true,sumCents:50000};
 const saved={version:1,day:'2026-11-30',accountId:'42',items:{A:item,B:{...item,sellerSumCents:20000}}};
 const fresh={...saved,items:{A:{...item,sellerSumCents:770000},B:{...item,sellerSumCents:88888}}};
 const merged=withSellerAmounts(saved,fresh,['A','B']);
 assert.deepEqual(merged.items.A,{...item,sellerSumCents:770000});
 assert.equal(merged.items.B,saved.items.B);
 assert.equal(withSellerAmounts(merged,fresh,['A']),merged);
 for(const changes of [{accountId:'43'},{day:'2026-12-01'}])
  assert.equal(withSellerAmounts(saved,{...fresh,...changes},['A']),saved);
 for(const changes of [{units:2},{schemas:{fbs:1}},{sumCents:0},{complete:false},{sellerSumCents:null},{sellerSumCents:-1}])
  assert.equal(withSellerAmounts(saved,{...fresh,items:{A:{...fresh.items.A,...changes}}},['A']),saved);
});

test('Старый полный день: загружается только недостающая сумма, с продолжением и без записи в РНП',async()=>{
 const now=new Date('2026-12-14T11:00:00Z'),day='2026-11-30',key='ozBuyerDay:'+day;
 const values=new Map(),calls=[];
 for(let i=0;i<31;i++){
  const d=new Date(now-i*86400000).toISOString().slice(0,10);
  values.set('ozBuyerDay:'+d,{day:d,accountId:'1',version:1,complete:true,items:{},summaryOrders:{},capturedAt:new Date().toISOString()});
 }
 const old=values.get(key),item={units:1,schemas:{fbo:1},sumCents:10025,complete:true};
 old.items={'05589':item,other:item};
 const pool={query:async(sql,params)=>{
  if(sql.includes("key='ozCfg'"))return {rows:[{value:{clientId:'1',apiKey:'test'}}]};
  if(sql.includes("key='ozSum'"))return {rows:[{metrics:{[day]:{'05589':{orders:3,orderSum:21500},other:{orders:1,orderSum:900}}}}]};
  if(sql.startsWith('select payload as value'))return {rows:[{value:structuredClone(values.get(params[1]))}]};
  if(sql.startsWith('select key,payload'))return {rows:[...values].filter(([k])=>k.startsWith('ozBuyerDay:')).map(([key,value])=>({key,value}))};
  if(sql.startsWith('insert into app_private.ozon_buyer_price_cache')){values.set(params[1],JSON.parse(params[2]));return {rows:[]};}
  throw Error(sql);
 }};
 const po={...posting(1),created_at:day+'T08:00:00Z',status:'delivered'};po.products[0].price='7700';
 const other={...po,posting_number:'b',products:[{...po.products[0],offer_id:'other'}]};
 const fetcher=async(url,params)=>{
  calls.push(url);
  if(url.endsWith('/get')){assert.equal(JSON.parse(params.body).posting_number,'a');return Response.json({result:po});}
  return Response.json({postings:url.includes('/fbo/list')?[po,other,{...po,posting_number:'c',status:'cancelled'}]:[],has_next:false});
 };
 const tick=()=>buyerPriceTick(pool,'droprise',{now,fetcher,pause:async()=>{},maxRequests:2});
 await tick();assert.deepEqual(values.get('ozBuyerSync').repairCodes,['05589']);
 values.get('ozBuyerSync').nextAt=0;await tick();
 assert.deepEqual(values.get(key),{...old,items:{...old.items,'05589':{...item,sellerSumCents:770000}}});
 assert.equal(calls.length,3);
 values.set(key,old);values.get('ozBuyerSync').nextAt=0;await tick();
 assert.equal(calls.length,3);
});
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
 const po={...posting(),created_at:new Date(Date.parse(today)-36000000).toISOString(),in_process_at:today+'T08:00:00Z',status:'delivered'};po.products[0].price='200';
 const cancelled={...po,posting_number:'b',status:'cancelled',products:[{...po.products[0],quantity:3,price:'120'}]};
 const fetcher=async(url)=>{calls.push(url);return Response.json(url.endsWith('/get')?{result:po}:url.includes('/fbo/list')?{postings:[po],has_next:false}:{result:{postings:[cancelled],has_next:false}});};
 await buyerPriceTick(pool,'droprise',{fetcher,pause:async()=>{},maxRequests:3});assert.equal(values.get('ozBuyerSync').index,1);
 values.get('ozBuyerSync').nextAt=0;
 await buyerPriceTick(pool,'droprise',{fetcher,pause:async()=>{},maxRequests:1});
 assert.equal(values.get('ozBuyerDay:'+today).items['05589'].priceAfter,100.25);
 assert.equal(values.get('ozBuyerDay:'+today).items['05589'].sellerSumCents,40000);
 assert.deepEqual(values.get('ozBuyerDay:'+today).summaryOrders['05589'],{units:5,cancelledUnits:3,sellerSumCents:76000});
 assert.equal(calls.filter(x=>x.endsWith('/get')).length,1);
 assert.deepEqual(values.get('ozSum').dailyProducts[today]['05589'],{orders:2,orderSum:400});
});

test('История сводки дополняется после обеих схем, не меняет РНП и не запрашивает цены покупателя',async()=>{
 const now=new Date('2026-12-15T10:00:00Z'),day='2026-11-02',key='ozBuyerDay:'+day;
 const old={day,accountId:'1',version:1,items:{A:{units:1,priceAfter:100,sellerSumCents:13000}},complete:true};
 const values=new Map([[key,old]]);
 for(let i=0;i<31;i++){
  const d=new Date(now-i*86400000).toISOString().slice(0,10);
  values.set('ozBuyerDay:'+d,{day:d,accountId:'1',version:1,complete:true,items:{},summaryOrders:{},capturedAt:new Date().toISOString()});
 }
 const pool={query:async(sql,params)=>{
  if(sql.includes("key='ozCfg'"))return {rows:[{value:{clientId:'1',apiKey:'test'}}]};
  if(sql.startsWith('select payload as value'))return {rows:[{value:structuredClone(values.get(params[1]))}]};
  if(sql.startsWith('select key,payload'))return {rows:[...values].filter(([k])=>k.startsWith('ozBuyerDay:')).map(([key,value])=>({key,value}))};
  if(sql.startsWith('insert into app_private.ozon_buyer_price_cache')){values.set(params[1],JSON.parse(params[2]));return {rows:[]};}
  throw Error(sql);
 }};
 const po={...posting(1),status:'cancelled',in_process_at:'2026-11-01T21:00:00Z'};
 po.products[0].price='15.10';
 const calls=[];
 const fetcher=async(url)=>{
  calls.push(url);
  return Response.json({postings:url.includes('/fbo/list')?[po]:[],has_next:false});
 };
 const tick=async maxRequests=>{
  if(values.has('ozBuyerSync'))values.get('ozBuyerSync').nextAt=0;
  const result=await buyerPriceTick(pool,'droprise',{now,fetcher,pause:async()=>{},maxRequests});
  assert.equal(result.error,null);
 };
 await tick(1);assert.deepEqual(values.get(key),old);
 await tick(2);assert.equal(calls.length,2);
 assert.deepEqual(values.get(key),{...old,summaryOrders:{'05589':{units:1,cancelledUnits:1,sellerSumCents:1510}}});
 await tick(2);assert.equal(calls.length,2);
});

test('Свежие заказы и суммы берутся из того же набора отправлений, без подстановки цены покупателя',()=>{
 const po=posting(3,10);po.products[0].price='100.25';po.products[0].name='Товар';
 const result=buyerOrderDay([{lines:buyerLines(po)}]);
 assert.deepEqual(result.dailyProducts['05589'],{orders:3,orderSum:300.75});
 assert.equal(result.orders.sum,300.75);assert.equal(result.orders.n,3);
 assert.equal(buyerOrderDay([{lines:buyerLines(posting())}]),null);
});
