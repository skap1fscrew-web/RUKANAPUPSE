import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {aggregateYandexLogistics,parseYandexLogisticsZip,overlayYandexLogistics,refreshYandexLogistics} from '../yandex-logistics.mjs';
import {ymLogistics,YM_CAMPAIGNS} from '../yandex-rnp.mjs';
const zip=await readFile(new URL('./fixtures/yandex-full-logistics.zip',import.meta.url));
const sheets=parseYandexLogisticsZip(zip),from='2026-11-20',to='2026-11-22';
const cfg={apiKey:'secret-test',businessId:1},campaigns=YM_CAMPAIGNS.map(id=>({id,clientId:330876903,business:{id:1},apiAvailability:'AVAILABLE'}));
const at=minutes=>new Date(Date.parse('2026-12-02T10:00:00Z')+minutes*60000);
test('Полная стоимость 04765: 824,15 + 1,72 + 170,28 = 996,15; две услуги не удваивают единицы',()=>{
 const days=aggregateYandexLogistics(sheets,from,to),x=days[from].items['04765'];
 assert.equal(x.logistics,996.15);assert.equal(x.logisticsUnits,1);assert.equal(x.cashCents,82587);assert.equal(x.pointsCents,17028);assert.equal(x.logisticsCents,99615);assert.equal(x.services['crossregional_delivery.json'].grossCents,17200);
 assert.equal(ymLogistics(days,'04765',from,'2026-11-21').value,996.15);assert.equal(ymLogistics(days,'04765',from,'2026-11-21').units,2);assert.equal(days[from].dateBasis,'service-date');
 assert.equal(ymLogistics(days,'04765',from,to).units,2);assert.equal(ymLogistics(days,'04765',from,to).value,910.15);
});
test('Корректировки сохраняют знак; комиссия не входит, многотоварный заказ считается по своему SKU',()=>{
 const days=aggregateYandexLogistics(sheets,from,to);assert.equal(days[to].items['04765'].logistics,-172);assert.equal(days['2026-11-21'].items['05532'].logistics,50);assert.equal(days['2026-11-21'].items['05522'].logistics,200);
 const small={'delivery.json':[],'express_delivery.json':[],'crossregional_delivery.json':[{orderId:1,shopSku:'01',count:1,serviceDateTime:from,servicePrice:50,netting:10}]};assert.equal(aggregateYandexLogistics(small,from,from)[from].items['01'].logistics,60);
});
test('Неполные строки и повреждённые архивы отклоняются; строки без количества не дают ложного среднего',()=>{
 assert.throws(()=>parseYandexLogisticsZip(Buffer.alloc(50)),/ZIP/);
 assert.throws(()=>aggregateYandexLogistics({'delivery.json':[]},from,to),/SHEETS/);
 const data=structuredClone(sheets);data['delivery.json'][0].servicePrice=null;assert.throws(()=>aggregateYandexLogistics(data,from,to),/ROW/);
 data['delivery.json'][0].servicePrice=100;data['delivery.json'][0].count=0;data['crossregional_delivery.json']=[];const days=aggregateYandexLogistics(data,from,to);assert.equal(days[from].items['04765'].logistics,null);assert.equal(ymLogistics(days,'04765',from,from).value,null);
});
test('Старая денежная логистика не подставляется; цена и остальные метрики сохраняются',()=>{
 const old={[from]:{complete:true,items:{'04765':{orders:2,priceBefore:16483,logistics:825.87,logisticsCents:165174,logisticsUnits:2}}}};
 assert.equal(overlayYandexLogistics(old,{})[from].items['04765'].logistics,null);
 const result=overlayYandexLogistics(old,aggregateYandexLogistics(sheets,from,to));assert.equal(result[from].items['04765'].logistics,996.15);assert.equal(result[from].items['04765'].orders,2);assert.equal(result[from].items['04765'].priceBefore,16483);assert.equal(old[from].items['04765'].logistics,825.87);
 assert.equal(ymLogistics(old,'04765',from,to).value,null);
});
test('Очередь сохраняет reportId, не спамит API, сверяет старые дни и берёт только Москвина',async()=>{
 const db=new PGlite(),pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};let generated=0,polled=0;
 try{await db.exec('create schema app_private');await db.exec(await readFile(new URL('../sql/014-finance.sql',import.meta.url),'utf8'));await db.exec('create table droprise_settings(key text primary key,value jsonb,updated_at timestamptz default now());');await db.query('insert into droprise_settings values($1,$2)',['ymCfg',JSON.stringify(cfg)]);
  await db.query('insert into droprise_settings values($1,$2)',['ymLogisticsDay:'+from,JSON.stringify({complete:true,version:1,clientId:330876903,items:{'04765':{fullLogistics:true,logistics:999}}})]);
  const fetcher=async(url,opt)=>{
   if(String(url).endsWith('/campaigns'))return Response.json({campaigns});
   if(String(url).includes('/generate?')){generated++;const body=JSON.parse(opt.body);assert.deepEqual(body.campaignIds,YM_CAMPAIGNS);assert.equal(body.businessId,1);return Response.json({result:{reportId:'report-1'}});}
   if(String(url).includes('/reports/info/')){polled++;return Response.json({result:polled===1?{status:'PROCESSING'}:{status:'DONE',file:'https://report.example/file.zip'}});}
   assert.equal(opt.headers,undefined);return new Response(zip);
  };
  await refreshYandexLogistics(pool,{fetcher,now:at(0)});let state=(await db.query("select value from droprise_settings where key='ymLogisticsSync'")).rows[0].value;assert.equal(state.pending.id,'report-1');
  await refreshYandexLogistics(pool,{fetcher,now:at(.5)});assert.equal(generated,1);assert.equal(polled,0);
  await refreshYandexLogistics(pool,{fetcher,now:at(1)});await refreshYandexLogistics(pool,{fetcher,now:at(2)});assert.equal(generated,1);assert.equal(polled,2);
  state=(await db.query("select value from droprise_settings where key='ymLogisticsSync'")).rows[0].value;assert.equal(state.pending,null);assert.equal(state.error,null);assert.ok(state.nextAt>at(2).getTime());
  assert.equal((await db.query('select value from droprise_settings where key=$1',['ymLogisticsDay:'+from])).rows[0].value.items['04765'].logistics,996.15);
  assert.equal((await db.query("select value from droprise_settings where key='ymLogisticsDay:2026-11-21'")).rows[0].value.items['04765'].logistics,996.15);
 }finally{await db.close();}
});
test('Ошибка не стирает успех, сохраняет незавершённый reportId и даёт паузу минимум 15 минут',async()=>{
 const db=new PGlite();try{await db.exec('create schema app_private');await db.exec(await readFile(new URL('../sql/014-finance.sql',import.meta.url),'utf8'));await db.exec('create table droprise_settings(key text primary key,value jsonb,updated_at timestamptz default now());');
 const pending={id:'r',from,to,clientId:330876903,businessId:1,campaignIds:YM_CAMPAIGNS};for(const[key,value]of [['ymCfg',cfg],['ymLogisticsSync',{pending}],['ymLogisticsDay:'+from,{complete:true,version:1,items:{ok:true}}]])await db.query('insert into droprise_settings values($1,$2)',[key,JSON.stringify(value)]);
 await refreshYandexLogistics(db,{now:at(0),fetcher:async url=>String(url).endsWith('/campaigns')?Response.json({campaigns}):new Response('',{status:429})});const value=(await db.query("select value from droprise_settings where key='ymLogisticsSync'")).rows[0].value;assert.equal(value.pending.id,'r');assert.equal(value.error,'YM_HTTP_429');assert.equal(value.nextAt,at(15).getTime());assert.equal((await db.query('select value from droprise_settings where key=$1',['ymLogisticsDay:'+from])).rows[0].value.items.ok,true);
 }finally{await db.close();}
});
