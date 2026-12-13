import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadWbCalculatorContext} from '../wb-economics-history.mjs';
import {loadWbRnp} from '../wb-rnp.mjs';
import {createWbFbsCommissionLoader} from '../wb-fbs-commission.mjs';
test('WB SQL: контекст и строки изолированы по проекту, будущие даты и другие товары исключены',async()=>{
 const db=new PGlite();try{
  await db.exec(`create schema app_private;create table droprise_products(id text,data jsonb);create table products(id text,data jsonb);create table droprise_settings(key text primary key,value jsonb);create table settings(key text primary key,value jsonb);create table app_private.wb_price_snapshots(project text,snapshot_day date,captured_at timestamptz,payload jsonb);`);
  await db.query('insert into droprise_products values($1,$2)',['p',JSON.stringify({code:'001',wb:'10'})]);
  await db.query('insert into products values($1,$2)',['p',JSON.stringify({code:'001',wb:'10'})]);
  const values={wbOrdSum:{'10:2026-12-01':4000,'10:2026-12-01:n':1,'10:2026-12-01:f':3200,'10:2026-12-01:fn':1,'10:2026-12-03':99999,'10:2026-12-03:n':1},wbAdSpend:{'10:2026-12-01':200},wbAdMeta:{'2026-12-01':'ok'},wbOrdersMeta:{'2026-12-01':'ok'},'wbFinanceDay:2026-12-01':{complete:true,items:{10:{units:2,expenseCents:40000,commission:25}}},'inventoryCost:2026-12-01':{version:2,direct:true,items:{'001':{average:1000,uncertain:true}}},'inventoryCost:2026-12-03':{version:2,direct:true,items:{'001':{average:9999}}},wbApiKey:'secret-not-returned'};
  for(const [key,value]of Object.entries(values))await db.query('insert into droprise_settings values($1,$2)',[key,JSON.stringify(value)]);
  await db.query('insert into settings values($1,$2)',['wbFinanceDay:2026-12-01',JSON.stringify({items:{10:{average:99999,commission:28}}})]);
  await db.query('insert into app_private.wb_price_snapshots values($1,$2,$3,$4)',['melori','2026-12-02','2026-12-02T10:00:00Z',JSON.stringify({items:[{nmID:10,sizes:[{discountedPrice:77777}]}]})]);
  const calls=[];
  const loadFbsCommission=createWbFbsCommissionLoader({
   clock:()=>Date.parse('2026-12-02T00:00:00Z'),
   async fetcher(url, options){
    calls.push(url);
    assert.equal(options.headers.Authorization,'secret-not-returned');
    if(url.endsWith('/seller-info')) return Response.json({name:'ИП Капитин Сергей'});
    if(url.endsWith('/cards/list')) {
     const {settings}=JSON.parse(options.body);
     assert.deepEqual(settings.filter,{withPhoto:-1,textSearch:'10'});
     return Response.json({cards:[{nmID:100,subjectID:2},{nmID:10,subjectID:3}]});
    }
    assert.match(url,/\/tariffs\/commission\?locale=ru$/);
    return Response.json({report:[{subjectID:2,paidStorageKgvp:22,kgvpMarketplace:36},{subjectID:3,subjectName:'Наушники',paidStorageKgvp:25,kgvpMarketplace:34.5}]});
   },
  });
  const options={today:'2026-12-02',loadFbsCommission};
  let result=await loadWbCalculatorContext(db,'droprise','001',options);
  assert.equal(result.price.value,4000);assert.equal(result.cost.value,1000);assert.equal(result.spp.value,20);assert.equal(result.drr.value,5);assert.equal(result.logistics.value,200);
  assert.deepEqual(result.commission,{value:34.5,day:'2026-12-02',label:'Тариф FBS WB · Наушники'});assert.ok(!JSON.stringify(result).includes('secret-not-returned'));
  const melori=await loadWbCalculatorContext(db,'melori','001',options);assert.equal(melori.commission.value,28);
  const missing=await loadWbCalculatorContext(db,'droprise','002',{today:'2026-12-02'});assert.equal(missing.price.value,null);
  const tariffOnlyPool={query:(sql,params)=>{
   assert.match(sql,/select data from droprise_products|select key,value from droprise_settings where key in \('wbApiKey','wbAdKey'\)/);
   return db.query(sql,params);
  }};
  assert.deepEqual(await loadWbCalculatorContext(tariffOnlyPool,'droprise','001',{...options,commissionOnly:true}),
   {commission:result.commission});
  assert.deepEqual(await loadWbCalculatorContext(tariffOnlyPool,'droprise','002',{...options,commissionOnly:true}),
   {commission:{value:null,reason:'Товар не найден'}});
  const history=await loadWbRnp(db,'droprise','2026-12-01','2026-12-02');assert.equal(history.days['2026-12-01'].finance.items[10].commission,25);assert.equal(history.days['2026-12-01'].finance.items[10].average,undefined);
  await db.query('insert into app_private.wb_price_snapshots values($1,$2,$3,$4)',['droprise','2026-12-02','2026-12-02T10:00:00Z',JSON.stringify({items:[{nmID:10,sizes:[{discountedPrice:4500},{discountedPrice:4600}]}]})]);
  result=await loadWbCalculatorContext(db,'droprise','001',options);assert.equal(result.price.value,null);assert.equal(calls.length,3);
 }finally{await db.close();}
});
test('WB FBS: при отсутствии тарифа FBS ставка склада не применяется',async()=>{
 const pool={query:async()=>({rows:[{key:'wbApiKey',value:'test'}]})};
 const load=createWbFbsCommissionLoader({fetcher:async url=>{
  if(url.endsWith('/seller-info')) return Response.json({name:'ИП Капитин Сергей'});
  if(url.endsWith('/cards/list')) return Response.json({cards:[{vendorCode:'001',subjectID:10}]});
  return Response.json({report:[{subjectID:10,paidStorageKgvp:25,kgvpMarketplace:null}]});
 }});
 const result=await load(pool,{code:'001'});
 assert.equal(result.value,null);
 assert.match(result.reason,/тариф FBS/);
});
test('WB расход рекламы: нулевой свежий день сохраняется, неполный ответ и замороженная история защищены',async()=>{
 const {saveWbAdvertisingSpend}=await import('../wb-rnp.mjs'),db=new PGlite(),pool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
 try{await db.exec('create table settings(key text primary key,value jsonb,updated_at timestamptz default now());');
  await db.query('insert into settings(key,value) values($1,$2)',['wbAdSpend',JSON.stringify({'10:2026-11-18':100,'10:2026-11-30':40,'10:2026-12-01':30})]);await db.query('insert into settings(key,value) values($1,$2)',['wbAdMeta',JSON.stringify({'2026-11-18':'ok','2026-11-30':'ok','2026-12-01':'ok'})]);
  await saveWbAdvertisingSpend(pool,'settings',{'2026-11-18':{complete:true,spendComplete:true,items:{10:{spendCents:99999}}},'2026-11-30':{complete:true,spendComplete:true,items:{}},'2026-12-01':{complete:true,spendComplete:false,items:{10:{spendCents:0}}},'2026-12-02':{complete:true,spendComplete:true,items:{10:{spendCents:563}}}},'2026-12-02');
  const values=Object.fromEntries((await db.query('select key,value from settings')).rows.map(x=>[x.key,x.value]));assert.equal(values.wbAdSpend['10:2026-11-18'],100);assert.equal(values.wbAdSpend['10:2026-11-30'],undefined);assert.equal(values.wbAdSpend['10:2026-12-01'],30);assert.equal(values.wbAdSpend['10:2026-12-02'],5.63);assert.equal(values.wbAdMeta['2026-11-30'],'2026-12-02');
 }finally{await db.close();}
});
