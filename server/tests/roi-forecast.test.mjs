import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {forecastDay,parametersAtDay,refreshForecasts} from '../roi-forecast.mjs';
const code='05532',day='2026-12-01';
const fixture=()=>({day,today:'2026-12-02',params:{accountId:'moskvin',tax:'8',items:{[code]:{commissionOz:'30',acquiringOz:'1',brandPromotionOz:'1.5',packagingOz:'15',buybackOz:'0',logisticsOz:'9999'}}},orders:{dailyProducts:{[day]:{[code]:{orders:1,orderSum:1000}},'2026-11-30':{[code]:{orders:100,orderSum:999999}}}},advertising:{dayMeta:{[day]:{complete:true}},dailyProducts:{[day]:{[code]:100},'2026-11-30':{[code]:1}}},cost:{version:2,direct:true,uncertain:true,items:{[code]:{average:200}}},buyer:{accountId:'moskvin',items:{[code]:{complete:true,units:1,sumCents:80000}}},price:{account_id:'moskvin',payload:{items:[{offer_id:code,commissions:{sales_percent_fbo:30}}]}},logistics:[{day:'2026-11-16',payload:{items:{[code]:{soldUnits:100,returnedUnits:0,expenseCents:99999999}}}},{day:'2026-11-17',payload:{items:{[code]:{soldUnits:1,returnedUnits:0,expenseCents:10000}}}},{day:'2026-11-30',payload:{items:{[code]:{soldUnits:9,returnedUnits:0,expenseCents:270000}}}},{day,payload:{items:{[code]:{soldUnits:100,returnedUnits:0,expenseCents:99999999}}}}]});
test('ROI использует дневные цену, скидку и ДРР; логистика взвешена по единицам за D−14…D−1',()=>{
 const result=forecastDay(fixture()),x=result.items[code];
 assert.deepEqual(x.missing,[]);assert.equal(x.inputs.priceOz,1000);assert.equal(x.inputs.sppOz,20);assert.equal(x.inputs.drrOz,10);assert.equal(x.inputs.logisticsManualOz,280);
 // 1000 − (200 + 280 + 15 + 300 + 10 + 64 + 100 + 15) = 16; 16 / 200 × 100 = 8%.
 assert.equal(x.profit,16);assert.equal(x.roi,8);assert.equal(x.sources.logistics.units,10);assert.equal(x.sources.logistics.days,2);assert.equal(result.from,'2026-11-17');assert.equal(result.to,'2026-11-30');
});
test('Историческая комиссия имеет приоритет; разные тарифы размеров не усредняются',()=>{
 const f=fixture();f.params.items[code].commissionOz='99';assert.equal(forecastDay(f).items[code].inputs.commissionOz,30);
 f.price.payload.items.push({offer_id:code+'_L',commissions:{sales_percent_fbo:40}});const x=forecastDay(f).items[code];assert.equal(x.roi,null);assert.ok(x.missing.some(x=>x.includes('разные комиссии')));
});
test('Текущий тариф разрешён только для стартового дня и своего кабинета, явно помечен',()=>{
 const f=fixture();f.price=null;delete f.params.items[code].commissionOz;f.fallback={accountId:'moskvin',capturedAt:'2026-12-02T10:00:00Z',items:[{offer_id:code,commissions:{sales_percent_fbo:34}}]};
 let x=forecastDay(f).items[code];assert.equal(x.roi,-12);assert.equal(x.estimated,true);assert.equal(x.sources.commission.capturedAt,f.fallback.capturedAt);
 f.fallback.accountId='chatova';assert.equal(forecastDay(f).items[code].roi,null);
 f.fallback.accountId='moskvin';f.day='2026-12-02';assert.ok(forecastDay(f).items[code].missing.includes('Нет комиссии FBO на дату'));
});
test('Пропуски, другая учётная запись и несовпадающие количества не превращаются в нули',()=>{
 for(const mutate of [f=>{f.advertising.dayMeta={}},f=>{f.buyer.accountId='chatova'},f=>{f.buyer.items[code].units=2},f=>{f.cost.items[code].average=null},f=>{f.logistics=[]}]){const f=fixture();mutate(f);const x=forecastDay(f).items[code];assert.equal(x.roi,null);assert.ok(x.missing.length);}
 assert.equal(forecastDay({...fixture(),day:'2026-11-30'}),null);assert.equal(forecastDay({...fixture(),day:'2026-12-03'}),null);
});
test('Нулевые реклама, комиссия и скидка допустимы; ДРР свыше 100% даёт убыток',()=>{
 const f=fixture();f.advertising.dailyProducts[day][code]=0;f.price.payload.items[0].commissions.sales_percent_fbo=0;f.buyer.items[code].sumCents=100000;
 let x=forecastDay(f).items[code];assert.equal(x.inputs.drrOz,0);assert.equal(x.inputs.sppOz,0);assert.equal(x.inputs.commissionOz,0);assert.ok(Number.isFinite(x.roi));
 f.advertising.dailyProducts[day][code]=2000;x=forecastDay(f).items[code];assert.equal(x.inputs.drrOz,200);assert.ok(x.roi<0);assert.deepEqual(x.missing,[]);
});
test('Настройки восстанавливаются на конец московского дня; будущие правки и новые карточки не попадают назад',()=>{
 const products=[{id:'p',data:{code,commissionOz:'70',packagingOz:'15'}},{id:'new',data:{code:'NEW',commissionOz:'70'}}],settings={unitConst:{tax:'10'},ozCfg:{clientId:'new-account',apiKey:'never-return-this'}};
 const audit=[{id:1,kind:'product',row_key:'p',created_at:'2026-12-01T21:00:00Z',old_value:{data:{code,commissionOz:'30',packagingOz:'0'}}},{id:2,kind:'product',row_key:'new',created_at:'2026-12-02T10:00:00Z',old_value:null},{id:3,kind:'setting',row_key:'unitConst',created_at:'2026-12-02T10:00:00Z',old_value:{value:{tax:'8'}}},{id:4,kind:'setting',row_key:'ozCfg',created_at:'2026-12-02T10:00:00Z',old_value:{value:{clientId:'moskvin',apiKey:'secret'}}}];
 const x=parametersAtDay(products,settings,audit,day);assert.equal(x.items[code].commissionOz,'30');assert.equal(x.items[code].packagingOz,'0');assert.equal(x.items.NEW,undefined);assert.equal(x.tax,'8');assert.equal(x.accountId,'moskvin');assert.ok(!JSON.stringify(x).includes('secret'));assert.ok(!JSON.stringify(x).includes('never-return-this'));
});
test('SQL и дневной кэш изолируют проект, не сохраняют ключи, не пишут одинаковый расчёт повторно',async()=>{
 const db=new PGlite(),f=fixture();let writes=0,apiCalls=0;
 try{
 await db.exec(`create schema app_private;create table settings(key text primary key,value jsonb);create table droprise_settings(key text primary key,value jsonb);create table products(id text,data jsonb);create table droprise_products(id text,data jsonb);create table app_private.audit(id int,created_at timestamptz,table_name text,row_key text,old_value jsonb);create table app_private.ozon_logistics_days(project text,accrual_day date,payload jsonb);create table app_private.ozon_buyer_price_cache(project text,key text,payload jsonb);create table app_private.price_snapshots(project text,snapshot_day date,account_id text,captured_at timestamptz,payload jsonb);`);
 await db.query('insert into droprise_products values($1,$2)',['p',JSON.stringify({code,...f.params.items[code]})]);
 await db.query('insert into products values($1,$2)',['p',JSON.stringify({code,commissionOz:'99'})]);
 for(const [key,value] of [['ozCfg',{clientId:'moskvin',apiKey:'never-return-this'}],['unitConst',{tax:'8'}],['ozSum',f.orders],['ozAd',f.advertising],['inventoryCost:'+day,f.cost]])await db.query('insert into droprise_settings values($1,$2)',[key,JSON.stringify(value)]);
 for(const row of f.logistics)await db.query('insert into app_private.ozon_logistics_days values($1,$2,$3)',['droprise',row.day,JSON.stringify({...row.payload,accountId:'moskvin'})]);
 await db.query('insert into app_private.ozon_buyer_price_cache values($1,$2,$3)',['droprise','ozBuyerDay:'+day,JSON.stringify(f.buyer)]);
 await db.query('insert into app_private.price_snapshots values($1,$2,$3,$4,$5)',['droprise',day,'moskvin',day+'T20:59:00Z',JSON.stringify(f.price.payload)]);
 const pool={query:async(sql,params)=>{if(sql.startsWith('insert'))writes++;return db.query(sql,params);}};
 const options={now:new Date('2026-12-02T10:00:00Z'),fetcher:async()=>{apiCalls++;return Response.json({items:[{offer_id:code,product_id:1,commissions:{sales_percent_fbo:30}}]});}};
 await refreshForecasts(pool,'droprise',options);const value=(await db.query("select value from droprise_settings where key='ozRoiDay:2026-12-01'")).rows[0].value;
 assert.equal(value.items[code].roi,8);assert.ok(!JSON.stringify(value).includes('never-return-this'));const count=writes;
 await refreshForecasts(pool,'droprise',{...options,now:new Date('2026-12-02T10:05:00Z')});assert.equal(writes,count);assert.equal(apiCalls,1);
 assert.equal((await db.query("select count(*) as n from settings where key like 'ozRoiDay:%'")).rows[0].n,0);
 await refreshForecasts(pool,'droprise',{...options,now:new Date('2026-12-15T10:00:00Z')});assert.deepEqual((await db.query("select value from droprise_settings where key='ozRoiDay:2026-12-01'")).rows[0].value,value);
 }finally{await db.close();}
});

test('API отдаёт только свой проект и допустимые даты, требует входа и не выполняет запись',async()=>{
 const {createApp}=await import('../app.mjs');let tables=[];
 const pool={query:async(sql,params)=>{
  if(sql.includes('app_private.sessions'))return {rows:[{id:'user',email:'test@example.test',csrf:'csrf'}]};
  assert.ok(sql.startsWith('select value'));tables.push(sql.includes('droprise_settings')?'droprise':'melori');
  return {rows:[{value:{version:1,day:'2026-12-01',items:{[code]:{roi:42}}}},{value:{version:1,day:'2026-11-30'}},{value:{version:1,day:'2099-12-01'}}]};
 }};
 const app=createApp({pool,origin:'https://test',serviceKey:'x'.repeat(32)});
 const request=query=>new Request('https://test/api/roi-forecast?'+query,{headers:{cookie:'allplugs_session=test'}});
 assert.equal((await app(new Request('https://test/api/roi-forecast?project=droprise&from=2026-12-01&to=2026-12-02'))).status,401);
 for(const project of ['droprise','melori']){const r=await app(request(`project=${project}&from=2026-12-01&to=2026-12-02`));assert.equal(r.status,200);assert.deepEqual(Object.keys((await r.json()).days),['2026-12-01']);}
 assert.deepEqual(tables,['droprise','melori']);
 for(const query of ['project=unknown&from=2026-12-01&to=2026-12-02','project=droprise&from=2026-02-31&to=2026-12-02','project=droprise&from=2025-01-01&to=2026-12-02'])assert.equal((await app(request(query))).status,400);
});

test('Пустые необязательные поля используют те же значения по умолчанию, что калькулятор',()=>{
 const f=fixture();Object.assign(f.params.items[code],{acquiringOz:'',taxRateOz:'',brandPromotionOz:'',starsOz:'',packagingOz:''});
 const x=forecastDay(f).items[code];assert.equal(x.inputs.acquiringOz,1);assert.equal(x.inputs.taxRateOz,0);assert.ok(Math.abs(x.roi-55)<1e-10);
});
