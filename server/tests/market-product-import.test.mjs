import test from 'node:test';
import assert from 'node:assert/strict';
import {planMarketplaceProducts,collectYandexProductDiscovery,importMarketplaceProducts} from '../market-product-import.mjs';
import {PGlite} from '@electric-sql/pglite';
import {refreshMarketAvailability} from '../market-availability.mjs';
const candidate=(code,extra={})=>({code,offerId:code,market:'ozon',state:'sale',name:'Товар '+code,image:'https://example.com/photo.jpg',...extra});

test('Одна карточка на модель и проект; только подтверждённая продажа; существующие и удалённые не меняются',()=>{
 const existing=[{code:'00001',name:'Моё название'},{code:'00002',deletedAt:123},{code:'OLD',wb:'100'}];
 const result=planMarketplaceProducts(existing,[candidate('00001'),candidate('00002'),candidate('00003_M'),candidate('00003_L',{market:'wb',wb:'300'}),candidate('00004',{state:'off'}),candidate('00005',{state:'unknown'}),candidate('OTHER',{market:'wb',wb:'100'})]);
 assert.deepEqual(result.products.map(p=>p.code),['00003']);assert.equal(result.products[0].wb,'300');assert.equal(result.products[0].marketplaceImport.sources.length,2);assert.equal(result.issues.length,1);assert.equal(existing[0].name,'Моё название');
});
test('Контент разрешён с любой площадки той же модели; плохое фото, пропуски и неоднозначный WB откладываются',()=>{
 const r=planMarketplaceProducts([],[candidate('01',{image:null}),candidate('01',{market:'wb',state:'off',name:null,wb:'1'}),candidate('02',{image:'javascript:alert(1)'}),candidate('03',{name:''}),candidate('04',{market:'wb',wb:'4'}),candidate('04',{market:'wb',wb:'5'})]);
 assert.deepEqual(r.products.map(p=>p.code),['01']);assert.equal(r.issues.length,3);assert.equal(r.products[0].image,'https://example.com/photo.jpg');
});
test('ЯМ: все страницы только трёх магазинов Москвина; контент запрашивается строго по найденным SKU',async()=>{
 const paths=[];const cfg={apiKey:'test',businessId:1};const fetcher=async(url,opt)=>{paths.push(url);if(url.endsWith('/campaigns'))return Response.json({campaigns:[149301840,149262353,149262707].map(id=>({id,clientId:330876903,business:{id:1},apiAvailability:'AVAILABLE'}))});const b=JSON.parse(opt.body);if(url.includes('offer-mappings')){assert.deepEqual(b.offerIds,['01_M','02']);assert.equal(new URL(url).searchParams.has('limit'),false);return Response.json({result:{offerMappings:b.offerIds.map(offerId=>({offer:{offerId,name:offerId,pictures:['https://example.com/a.jpg']}}))}});}assert.deepEqual(b,{statuses:['PUBLISHED']});const u=new URL(url);if(u.pathname.includes('149301840'))return Response.json({result:{offers:[{offerId:u.searchParams.has('pageToken')?'02':'01_M',status:'PUBLISHED'}],...(!u.searchParams.has('pageToken')?{paging:{nextPageToken:'next'}}:{})}});return Response.json({result:{offers:[]}});};
 const r=await collectYandexProductDiscovery(cfg,{fetcher,pause:async()=>{}});assert.deepEqual(Object.keys(r.items),['01','02']);assert.equal(r.discovered.length,2);assert.equal(paths.filter(p=>p.includes('/offers?')).length,4);
 await assert.rejects(collectYandexProductDiscovery(cfg,{fetcher:async()=>Response.json({campaigns:[{id:149301840,clientId:999,business:{id:1},apiAvailability:'AVAILABLE'}]}),pause:async()=>{}}),/YM_/);
});
test('Импорт в PostgreSQL: повтор не создаёт дубли, проекты разделены, ручные поля сохранены',async()=>{
 const db=new PGlite();await db.exec('create table products(id uuid primary key,data jsonb);create table droprise_products(id uuid primary key,data jsonb);create table settings(key text,value jsonb);create table droprise_settings(key text,value jsonb);');
 // PGlite имеет одно соединение; адаптер воспроизводит pool.connect/release.
 const pool={connect:async()=>({query:db.query.bind(db),release(){}})};
 try{await db.query('insert into droprise_settings values($1,$2)',['statuses',JSON.stringify([{name:'В продаже'}])]);const first=await importMarketplaceProducts(pool,'droprise',[candidate('001')]);assert.equal(first.added.length,1);const id=first.added[0].id;await db.query('update droprise_products set data=data || $1::jsonb where id=$2',[JSON.stringify({name:'Ручное название',cost:'99'}),id]);const second=await importMarketplaceProducts(pool,'droprise',[candidate('001')]);assert.equal(second.added.length,0);const data=(await db.query('select data from droprise_products')).rows[0].data;assert.equal(data.name,'Ручное название');assert.equal(data.cost,'99');assert.equal(data.status,'В продаже');assert.equal((await db.query('select * from products')).rows.length,0);await importMarketplaceProducts(pool,'melori',[candidate('001')]);assert.equal((await db.query('select * from products')).rows.length,1);
 }finally{await db.close();}
});
test('Фоновый проход использует свежий кэш без повторных API-запросов и сохраняет карточку и отчёт',async()=>{
 const db=new PGlite(),pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
 try{await db.exec('create schema app_private;create table app_private.stock_snapshots(project text,marketplace text,snapshot_day date,captured_at timestamptz,payload jsonb);create table products(id uuid primary key,data jsonb);create table settings(key text primary key,value jsonb,updated_at timestamptz default now());');
  const cached={ozon:{accountId:'2175209',checkedAt:new Date().toISOString(),catalogueVersion:1,items:{},discovered:[candidate('00001')]},wb:{error:'HTTP_403',nextAttemptAt:Date.now()+3600000}};
  for(const[key,value]of [['ozCfg',{clientId:'2175209'}],['marketAvailability',cached]])await db.query('insert into settings(key,value) values($1,$2)',[key,JSON.stringify(value)]);
  await refreshMarketAvailability(pool,'melori',{fetcher:()=>{throw Error('API не должен вызываться');}});
  assert.equal((await db.query('select data from products')).rows[0].data.code,'00001');assert.equal((await db.query("select value from settings where key='marketProductImport'")).rows[0].value.added.length,1);
  await refreshMarketAvailability(pool,'melori',{fetcher:()=>{throw Error('API не должен вызываться');}});assert.equal((await db.query('select * from products')).rows.length,1);
 }finally{await db.close();}
});
