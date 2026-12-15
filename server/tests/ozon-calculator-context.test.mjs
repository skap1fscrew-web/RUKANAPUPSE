import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {calculatorContext,loadCalculatorContext} from '../ozon-calculator-context.mjs';

const code='05522',today='2026-12-02';
const snapshot=(day,values,account_id='moskvin')=>({snapshot_day:day,captured_at:day+'T20:59:30Z',account_id,payload:{items:values.map((price,index)=>({offer_id:code+'_'+index,price:{currency_code:'RUB',marketing_seller_price:String(price),price:'9999',marketing_price:'1'}}))}});
const fixture=()=>({code,today,accountId:'moskvin',
 orders:{dailyProducts:{'2026-11-18':{[code]:{orders:1,orderSum:1000}},'2026-11-20':{},'2026-12-01':{[code]:{orders:9,orderSum:9000}},'2026-12-02':{[code]:{orders:1,orderSum:100000}}}},
 advertising:{dayMeta:{'2026-11-18':{complete:true},'2026-11-20':{complete:true},'2026-12-01':{complete:true}},dailyProducts:{'2026-11-18':{[code]:100},'2026-11-20':{[code]:50},'2026-12-01':{}}},
 logistics:[{day:'2026-11-18',item:{soldUnits:1,returnedUnits:0,expenseCents:10000}},{day:'2026-12-01',item:{soldUnits:9,returnedUnits:0,expenseCents:270000}},{day:'2026-12-02',item:{soldUnits:1,returnedUnits:0,expenseCents:999999}}],
 buyers:[{key:'ozBuyerDay:2026-11-18',payload:{accountId:'moskvin',items:{[code]:{units:1,sumCents:50000,complete:true}}}},{key:'ozBuyerDay:2026-12-01',payload:{accountId:'moskvin',items:{[code]:{units:9,sumCents:810000,complete:true}}}}],
 cost:{key:'inventoryCost:2026-12-02',value:{uncertain:true,items:{[code]:{average:1734}}}},
});
test('Средние взвешены по единицам и обороту; расходы без заказов входят в ДРР; текущий день исключён',()=>{
 const result=calculatorContext(fixture());
 assert.deepEqual([result.from,result.to],['2026-11-18','2026-12-01']);
 assert.equal(result.logistics.value,280);assert.equal(result.logistics.units,10);
 assert.ok(Math.abs(result.spp.value-14)<1e-10);assert.equal(result.drr.value,1.5);assert.equal(result.drr.days,3);
 assert.equal(result.cost.value,1734);assert.equal(result.cost.uncertain,true);
});
test('Пропуски не становятся нулями; другой кабинет, неполные цены и несовпадающие количества исключены',()=>{
 const data=fixture();data.buyers[0].payload.accountId='chatova';data.buyers[1].payload.items[code].units=8;
 data.advertising.dayMeta={};data.logistics=[];
 const result=calculatorContext(data);
 assert.equal(result.spp.value,null);assert.equal(result.drr.value,null);assert.equal(result.logistics.value,null);
 assert.equal(calculatorContext({code,today}).cost.value,null);
});
test('Настоящие нулевые скидка и реклама сохраняются, а логистика не делится повторно на выкуп',()=>{
 const data=fixture();data.buyers[0].payload.items[code].sumCents=100000;data.buyers[1].payload.items[code].sumCents=900000;data.advertising.dailyProducts={};
 const result=calculatorContext(data);assert.equal(result.spp.value,0);assert.equal(result.drr.value,0);assert.equal(result.logistics.value,280);
});
test('Берётся последняя цена до СПП из РНП, включая сегодняшний день; будущие даты исключены',()=>{
 const data=fixture();data.orders.dailyProducts['2026-12-03']={[code]:{orders:1,orderSum:999999}};
 const result=calculatorContext(data);assert.equal(result.price.value,100000);assert.equal(result.price.day,today);assert.equal(result.price.source,'orders');
});
test('Более новый снимок без заказов использует цену продавца до СПП; за тот же день заказы имеют приоритет',()=>{
 const data=fixture();delete data.orders.dailyProducts[today];data.prices=[snapshot(today,[2100]),snapshot('2026-12-03',[999999]),snapshot(today,[8888],'chatova')];
 let result=calculatorContext(data);assert.equal(result.price.value,2100);assert.equal(result.price.source,'snapshot');assert.equal(result.price.day,today);
 data.orders.dailyProducts[today]={[code]:{orders:2,orderSum:4400}};
 result=calculatorContext(data);assert.equal(result.price.value,2200);assert.equal(result.price.source,'orders');
});
test('Разные цены вариантов не усредняются; отсутствие источника не превращается в нулевую цену',()=>{
 const data=fixture();delete data.orders.dailyProducts[today];data.prices=[snapshot(today,[2100,2300])];
 const result=calculatorContext(data);assert.equal(result.price.value,null);assert.equal(result.price.min,2100);assert.equal(result.price.max,2300);
 assert.deepEqual(calculatorContext({code,today}).price,{value:null});
});
test('SQL читает только выбранный проект, последний доступный себес до сегодняшней даты и нужный код',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema app_private;create table settings(key text primary key,value jsonb);create table droprise_settings(key text primary key,value jsonb);create table app_private.ozon_logistics_days(project text,accrual_day date,payload jsonb);create table app_private.ozon_buyer_price_cache(project text,key text,payload jsonb);create table app_private.price_snapshots(project text,snapshot_day date,captured_at timestamptz,account_id text,payload jsonb);`);
  const data=fixture();
  for(const [key,value] of [['ozCfg',{clientId:'moskvin',apiKey:'never-return-this'}],['ozSum',data.orders],['ozAd',data.advertising],['inventoryCost:2026-11-17',{version:2,items:{[code]:{average:1600}}}],['inventoryCost:2026-12-03',{version:2,direct:true,items:{[code]:{average:9999}}}],['inventoryCost:2026-12-02',{version:2,direct:true,uncertain:true,items:{other:{average:8888}}}]])await db.query('insert into droprise_settings values($1,$2)',[key,JSON.stringify(value)]);
  await db.query('insert into settings values($1,$2)',['inventoryCost:2026-12-02',JSON.stringify({version:2,direct:true,items:{[code]:{average:7777}}})]);
  for(const row of data.logistics)await db.query('insert into app_private.ozon_logistics_days values($1,$2,$3)',['droprise',row.day,JSON.stringify({accountId:'moskvin',items:{[code]:row.item}})]);
  for(const row of data.buyers)await db.query('insert into app_private.ozon_buyer_price_cache values($1,$2,$3)',['droprise',row.key,JSON.stringify(row.payload)]);
  const result=await loadCalculatorContext(db,'droprise',code,{now:new Date('2026-12-01T22:00:00Z')});
  assert.equal(result.cost.value,1600);assert.equal(result.cost.day,'2026-11-17');assert.equal(result.logistics.value,280);assert.ok(Math.abs(result.spp.value-14)<1e-10);
  assert.ok(!JSON.stringify(result).includes('never-return-this'));
  await db.query('update droprise_settings set value=$1 where key=$2',[JSON.stringify({dailyProducts:{}}),'ozSum']);
  for(const [project,row] of [['droprise',snapshot(today,[2100])],['droprise',snapshot('2026-12-03',[999999])],['melori',snapshot(today,[7777])],['droprise',snapshot(today,[8888],'chatova')]])await db.query('insert into app_private.price_snapshots values($1,$2,$3,$4,$5)',[project,row.snapshot_day,row.captured_at,row.account_id,JSON.stringify(row.payload)]);
  const priced=await loadCalculatorContext(db,'droprise',code,{now:new Date('2026-12-01T22:00:00Z')});
  assert.equal(priced.price.value,2100);assert.equal(priced.price.day,today);assert.equal(priced.price.source,'snapshot');
  await assert.rejects(loadCalculatorContext(db,'unknown',code),/Некорректный/);
 }finally{await db.close();}
});
