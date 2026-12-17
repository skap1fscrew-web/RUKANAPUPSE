import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadMarketSummary} from '../market-summary.mjs';
import {financeDays,wbOrdersDue} from '../wb-rnp.mjs';
import {marketSummary} from '../../src/lib/marketSummary.js';
import {YM_CLIENT,YM_CAMPAIGNS} from '../yandex-scope.mjs';
import {aggregateYmDays} from '../yandex-rnp.mjs';
import {aggregateYandexServices} from '../yandex-logistics.mjs';
import {aggregateRealization,refreshRealization} from '../yandex-realization.mjs';
import {collectWbAbcOrders,mergeWbAbcHistory} from '../product-abc.mjs';
import handler from '../functions/wb-orders.mjs';

const day='2026-11-25';
const sale={nmId:42,rrDate:day,currency:'RUB',sellerOperName:'Продажа',docTypeName:'Продажа',
  quantity:1,retailAmount:1000,forPay:800,deliveryService:0,paidStorage:0,paidAcceptance:0,
  penalty:0,deduction:0,additionalPayment:0,cashbackAmount:0,cashbackCommissionChange:0,cashbackDiscount:0};
const service={...sale,docTypeName:'',retailAmount:0,forPay:0,quantity:0};
test('WB · баллы за отзывы и лояльность сохраняют знак списания и возврата без типа документа',()=>{
  const points={...service,sellerOperName:'Сумма баллов, удержанных в рамках акции "Баллы за отзывы"'};
  const items=financeDays([
    {...points,rrdId:1,cashbackAmount:100},
    {...points,rrdId:2,cashbackAmount:-30},
    {...service,rrdId:3,sellerOperName:'Стоимость участия в программе лояльности',cashbackCommissionChange:'12.45'},
    {...service,rrdId:4,nmId:90,sellerOperName:'Неизвестно',cashbackAmount:10},
  ])[day].items;
  assert.equal(items[42].accruals.amountCents,-8245);
  assert.ok(!items[42].accruals.incomplete);
  assert.equal(items[90].accruals.incomplete,true);
});

test('WB · обновляем заказы раз в два часа и после полуночи МСК с учётом паузы после ошибки',()=>{
  const now=new Date('2026-12-16T20:00:00Z');
  const sync={to:'2026-12-15',sellerAmounts:true,checkedAt:'2026-12-16T18:00:01Z'};
  assert.equal(wbOrdersDue(undefined,now),true);
  assert.equal(wbOrdersDue(sync,now),false);
  assert.equal(wbOrdersDue(sync,new Date(now.getTime()+1000)),true);
  assert.equal(wbOrdersDue({...sync,checkedAt:now.toISOString()},new Date('2026-12-16T21:00:00Z')),true);
  assert.equal(wbOrdersDue({...sync,to:'2026-12-14',nextAt:now.getTime()+1},now),false);
});

test('WB · обновление ABC сохраняет старые суммы и не возвращает отменённые позиции',()=>{
  const initial={
    history:{'2026-04-01':{42:3},'2026-11-25':{43:1}},
    counts:{'42:2026-10-15':2,'43:2026-11-25':1},
    sellerCents:{'42:2026-04-01':32100,'42:2026-10-15':11200,'43:2026-11-25':9000},
  };
  const next=mergeWbAbcHistory(initial,{from:'2026-11-20',to:'2026-12-17',counts:{'43:2026-11-25':0}});
  assert.deepEqual(next.history,{'2026-04-01':{42:3},'2026-10-15':{42:2}});
  assert.deepEqual(next.sellerCents,{'42:2026-04-01':32100,'42:2026-10-15':11200});
  assert.equal(mergeWbAbcHistory(next,{from:'2027-01-01',to:'2027-01-28'}).history['2026-04-01'][42],3);
});

test('WB · для сводки учитывается только цена продавца, совпадение артикула и чужого nmId не удваивает заказ',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>Response.json([
    {date:day,nmId:42,supplierArticle:'51',priceWithDisc:191.25,finishedPrice:155},
    {date:day,nmId:51,finishedPrice:180},
    {date:day,nmId:42,isCancel:true,priceWithDisc:500},
  ]);
  try {
    const snapshot=await collectWbAbcOrders(handler,'test',[42,51],'2026-11-26');
    assert.equal(snapshot.counts['51:'+day],1);
    assert.deepEqual(snapshot.sellerCents,{['42:'+day]:19125});
    const next=mergeWbAbcHistory(snapshot,{from:'2026-11-26',to:'2026-12-23',counts:{}});
    assert.equal(next.sellerCents['42:'+day],19125);
    assert.equal(next.history[day][42],1);
  } finally {globalThis.fetch=original;}
});

test('Сводка · WB отдельно по ИП, без повторного вычета комиссии, фильтр, сверка и расходы кабинета',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create table settings(key text primary key,value jsonb); create table droprise_settings (like settings including all); create table products(data jsonb); create table droprise_products(data jsonb)');
    const save=(table,key,value)=>db.query('insert into '+table+' values ($1,$2)',[key,JSON.stringify(value)]);
    for(const [project,table,products] of [['droprise','droprise_settings','droprise_products'],['melori','settings','products']]){
      await db.query('insert into '+products+' values ($1)',[JSON.stringify({code:project,wb:42})]);
      const rows=financeDays([
        {...sale,rrdId:1},{...service,rrdId:2,nmId:0,paidStorage:15,sellerOperName:'Хранение'},
        {...sale,rrdId:3,nmId:99},
        {...service,rrdId:4,deliveryService:100,deliveryAmount:1,srid:'a',sellerOperName:'Доставка'},
      ]);
      await save(table,'wbFinanceDay:'+day,rows[day]);
      await save(table,'wbFunnelDay:'+day,{complete:true,spendComplete:true,items:{42:{spendCents:5000}}});
      await save(table,'inventoryCost:'+day,{version:2,day,direct:true,uncertain:false,items:{[project]:{average:300,uncertain:false}}});
      await save(table,'wbAbcOrders:v1',{from:day,to:day,counts:{['42:'+day]:2},sellerCents:{['42:'+day]:240000}});
      await save('settings','taxRate:'+(project==='melori'?'chatova':'kapitin')+':2026-11',
        {regime:'usn-income',rate:project==='melori'?8:6,vatRate:0});
      const raw=await loadMarketSummary(db,project,'wb',day,day);
      const all=marketSummary(raw),one=marketSummary(raw,new Set([project]));
      assert.equal(all.stats.sales.units,2);
      assert.equal(all.metrics.all.realizationCents,200000);
      assert.equal(all.metrics.all.partialProfit,true);
      assert.equal(all.rows.find(r=>r.scope==='account').cents,-1500);
      assert.equal(all.rows.find(r=>r.scope==='pending').code,'WB 99');
      assert.equal(one.stats.sales.units,1);
      assert.equal(one.stats.orders.cents,240000);
      assert.deepEqual(one.stats.byAmount.top,[{code:project,cents:240000}]);
      assert.equal(one.metrics.all.partialProfit,false);
      assert.equal(one.metrics.all.averageLogisticsCents,10000);
      assert.equal(one.metrics.all.profitCents,project==='melori'?27000:29000);
      assert.equal(all.metrics.all.profitCents,one.metrics.all.profitCents-1500);
      assert.equal(one.ads.ratio,5);
      assert.ok(one.rows.every(r=>r.scope==='item'));
      const partial=marketSummary(await loadMarketSummary(db,project,'wb',day,'2026-11-26'),new Set([project]));
      assert.equal(partial.partial,true);
      assert.deepEqual(partial.metrics.all,{...one.metrics.all,reportCoverage:'1 из 2 дн.'});
      assert.deepEqual(partial.ads,one.ads);
      assert.equal(partial.stats.days[1].sales,null);
      const empty=marketSummary(await loadMarketSummary(db,project,'wb','2026-11-24','2026-11-24'));
      assert.equal(empty.stats.sales.units,null);
      assert.equal(empty.stats.orders.cents,null);
      assert.equal(empty.metrics.all.profitCents,null);
      assert.equal(empty.metrics.all.realizationCents,null);
      assert.equal(empty.ads.expenseCents,null);
      await save(table,'wbOrderAnalyticsDay:'+day,{complete:true,items:{
        42:{orders:12,amountCents:2088000},99:{orders:1,amountCents:175000}}});
      const funnel=await loadMarketSummary(db,project,'wb',day,day);
      const selected=marketSummary(funnel,new Set([project]));
      assert.equal(selected.stats.orders.units,12);
      assert.equal(selected.stats.orders.cents,2088000);
      assert.equal(marketSummary(funnel).stats.orders.units,13);
      assert.equal(selected.metrics.all.profitCents,one.metrics.all.profitCents);
      await save(table,'wbOrderAnalyticsDay:2026-11-24',{complete:true,items:{}});
      const noOrders=marketSummary(await loadMarketSummary(db,project,'wb','2026-11-24','2026-11-24'));
      assert.equal(noOrders.stats.orders.units,0);
      assert.equal(noOrders.metrics.all.profitCents,null);
    }
  } finally {await db.close();}
});

test('Сводка WB · перечисление без повторной скидки и расходов из статистики кампаний',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create table settings(key text primary key,value jsonb); create table droprise_settings (like settings including all); create table products(data jsonb)');
    const save=(key,value)=>db.query('insert into settings values ($1,$2)',[key,JSON.stringify(value)]);
    for (const [code,wb] of [['06187',' 42 '],['06284',''],['06285',''],['06286','']]) {
      await db.query('insert into products values ($1)',[JSON.stringify({code,wb})]);
    }
    const cards=[['06187',42],['06284',51],['06285',52],['06285',53],['06286',42]];
    await save('marketAvailability',{wb:{catalogueVersion:1,discovered:cards.map(([offerId,wb])=>
      ({market:'wb',offerId,wb:String(wb)}))}});
    const finance=financeDays([
      {...sale,rrdId:1,cashbackDiscount:100},
      {...service,rrdId:2,nmId:51,deliveryService:20},
      {...service,rrdId:3,nmId:52,deliveryService:10},
      {...sale,rrdId:4,nmId:99,docTypeName:'Возврат',sellerOperName:'Возврат',forPay:50,cashbackDiscount:5},
      {...service,rrdId:5,nmId:0,paidStorage:12},
    ])[day];
    await save('wbFinanceDay:'+day,finance);
    await save('wbFunnelDay:'+day,{complete:true,spendComplete:true,items:{42:{spendCents:295}}});
    await save('inventoryCost:'+day,{version:2,day,direct:true,uncertain:false,items:{'06187':{average:300,uncertain:false}}});
    await save('taxRate:chatova:2026-11',{regime:'ausn-income',rate:8,vatRate:0});
    const raw=await loadMarketSummary(db,'melori','wb',day,day);
    const all=marketSummary(raw),one=marketSummary(raw,new Set(['06187']));
    assert.equal(all.rows.reduce((s,r)=>s+r.cents,0),(800-20-10-50-12)*100);
    assert.equal(all.partialAccruals,false);
    assert.equal(all.metrics.all.partialProfit,true);
    assert.deepEqual(all.rows.filter(r=>r.scope==='pending').map(r=>r.code),['WB 52','WB 99']);
    assert.equal(all.rows.find(r=>r.code==='06284').cents,-2000);
    assert.equal(one.rows.length,1);
    assert.equal(one.rows[0].cents,80000);
    assert.equal(one.ads.expenseCents,295);
    assert.equal(one.metrics.all.profitCents,80000-30000-8000-295);
    assert.equal(all.metrics.all.profitCents,one.metrics.all.profitCents-2000-1200);
    assert.equal(all.dailyMetrics[day].profitCents,all.metrics.all.profitCents);
    assert.equal((await db.query('select value from settings where key=$1',['wbFinanceDay:'+day])).rows[0].value.items[42].accruals.amountCents,90000);
    const gap=marketSummary(await loadMarketSummary(db,'melori','wb',day,'2026-11-26'));
    assert.equal(gap.partialAccruals,true);
  } finally {await db.close();}
});

test('ЯМ · только три магазина, заказы до скидки, отдельный день услуг, пропуски не нули',async()=>{
  const scope={complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:day};
  const cache={...scope};
  const db={query:async()=>({rows:[
    {key:'ymOrderCache:v1',value:cache},
    {key:'ymDay:'+day,value:{day,complete:true,dateBasis:'order-created',items:{
      x:{orders:2,priceUnits:2,orderSumCents:20000,sales:1,feeCents:1000},
      y:{financeUnallocated:true,orders:1,priceUnits:0,priceMissing:1,sales:3,feeCents:0}}}},
    {key:'ymLogisticsDay:'+day,value:{...scope,version:1,day,items:{
      x:{logisticsUnits:2,services:{'delivery.json':{grossCents:3000,cashCents:1000}}}}}},
  ]})};
  await assert.rejects(loadMarketSummary(db,'melori','ym',day,day),/MARKET_SCOPE/);
  const raw=await loadMarketSummary(db,'droprise','ym',day,day);
  assert.equal(marketSummary(raw).stats.orders.cents,null);
  assert.deepEqual(marketSummary(raw).stats.byAmount.top,[{code:'x',cents:20000},{code:'y',cents:null}]);
  assert.deepEqual(marketSummary(raw).stats.byAmount.gaps,[{code:'y',days:[{day,units:1}]}]);
  assert.equal(marketSummary(raw).rows.find(r=>r.scope==="pending").cents,null);
  const one=marketSummary(raw,new Set(['x']));
  assert.equal(one.stats.orders.cents,20000);
  assert.deepEqual(one.stats.byAmount.top,[{code:'x',cents:20000}]);
  assert.equal(one.stats.sales.units,1);
  assert.equal(one.stats.sales.cents,null);
  assert.equal(one.metrics.all.profitCents,null);
  assert.equal(one.ads.expenseCents,null);
  assert.equal(one.metrics.all.averageLogisticsCents,1500);
  assert.deepEqual(one.rows.map(r=>r.cents),[-1000,-3000]);
  cache.campaignIds=[...YM_CAMPAIGNS,1];
  assert.equal(marketSummary(await loadMarketSummary(db,'droprise','ym',day,day)).stats.orders.units,null);
});

test('ЯМ · сумма до скидки в день доставки, восстановление старого снимка без выдачи заказов',async()=>{
  const delivery='2026-11-26';
  const order={id:'sensitive',campaignId:YM_CAMPAIGNS[0],currency:'RUB',creationDate:day,
    status:'DELIVERED',statusUpdateDate:delivery,commissions:[],items:[{shopSku:'x_1',count:3,
      prices:[{type:'BUYER',costPerItem:90},{type:'MARKETPLACE',costPerItem:20}],
      details:[{itemStatus:'REJECTED',itemCount:1}]}]};
  const days=aggregateYmDays([order],['x'],day,delivery);
  assert.equal(days[day].items.x.sales,0);
  assert.equal(days[delivery].items.x.salesCents,22000);
  const cache={complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:day,orders:[order]};
  const db={query:async()=>({rows:[{key:'ymOrderCache:v1',value:cache},
    ...Object.values(days).map(value=>({key:'ymDay:'+value.day,value}))]})};
  const load=()=>loadMarketSummary(db,'droprise','ym',delivery,delivery);
  delete days[delivery].items.x.salesCents;
  const raw=await load();
  assert.ok(!JSON.stringify(raw).includes('sensitive'));
  assert.deepEqual(marketSummary(raw).stats.sales,{count:1,pricedDays:1,units:2,cents:22000});
  order.items[0].count=2;
  assert.equal(marketSummary(await load()).stats.sales.cents,null);
  order.items[0].count=3;
  order.campaignId=123;
  assert.equal(marketSummary(await load()).stats.sales.cents,null);
  order.campaignId=YM_CAMPAIGNS[0];
  cache.orders=[{...order,id:'a',items:[{shopSku:'x',count:1}]},order];
  days[delivery].items.x.sales=3;
  assert.equal(marketSummary(await load()).stats.sales.cents,null);
});

test('ЯМ · отчёт по услугам заменяет FEE без двойного учёта, отдельно по товарам и ИП',async()=>{
  const row={serviceDateTime:day+' 10:00:00',businessId:1,inn:'owner',shopSku:'x_1'};
  const sheets={
    'placement.json':[{...row,totalAmount:5,netting:45},{...row,totalAmount:-3,netting:-2}],
    'payment_transfer.json':[{...row,servicePrice:7}],
    'payment_accepting.json':[{...row,shopSku:'y',servicePrice:0.15}],
    'boost.json':[{...row,serviceDateTime:null,serviceDate:day,servicePrice:1,netting:9}],
    'order_processing.json':[{...row,shopSku:null,servicePrice:15}],
  };
  const services=aggregateYandexServices(sheets,day,day,1)[day];
  const scope={complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:day};
  const db={query:async()=>({rows:[
    {key:'ymOrderCache:v1',value:scope},
    {key:'ymServicesDay:'+day,value:services},
    {key:'ymDay:'+day,value:{day,complete:true,dateBasis:'order-created',items:{x:{sales:1,feeCents:888,financeUnallocated:true}}}},
  ]})};
  const raw=await loadMarketSummary(db,'droprise','ym',day,day);
  const all=marketSummary(raw),one=marketSummary(raw,new Set(['x']));
  assert.deepEqual(one.rows.map(r=>r.cents),[-4500,-700,-1000]);
  assert.equal(all.rows.find(r=>r.scope==='account').cents,-1500);
  assert.equal(all.rows.find(r=>r.code==='y').cents,-15);
  assert.equal(all.ads.expenseCents,1000);
  assert.equal(all.ads.ratio,null);
  assert.equal(all.metrics.all.profitCents,null);
  assert.equal(marketSummary(raw,new Set(['y'])).ads.expenseCents,null);
  services.clientId=42;
  assert.equal(marketSummary(await loadMarketSummary(db,'droprise','ym',day,day)).ads.expenseCents,null);
  assert.deepEqual(aggregateYandexServices(sheets,day,day,2),{});
  sheets['placement.json'][0].inn='other';
  assert.deepEqual(aggregateYandexServices(sheets,day,day,1),{});
});

test('ЯМ · прибыль за вычетом возвратов, услуг, налога и себестоимости только после сверки трёх магазинов',async()=>{
  const db=new PGlite(),month=day.slice(0,7);
  const scope={complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,version:1,day};
  const sheets={
    'delivered.json':[{yourSku:'x_1',deliveryDate:'25.11.2026',deliveredCount:3,deliveredPriceSumWithVatAndNoDiscounts:3000}],
    'returned.json':[{yourSku:'x',deliveryDate:'21.11.2026',returnWarehouseOrScAcceptDate:'25.11.2026',
      returnedCount:1,returnPriceSumWithVatAndNoDiscounts:1000}],
  };
  const days=aggregateRealization(sheets,month);
  assert.deepEqual(days[day].x,{sold:3,soldCents:300000,returned:1,returnedCents:100000});
  assert.throws(()=>aggregateRealization(sheets,'2026-10'),/REALIZATION_ROW/);
  assert.throws(()=>aggregateRealization({},month),/REALIZATION_FILES/);
  try {
    await db.exec('create table settings(key text primary key,value jsonb); create table droprise_settings (like settings including all)');
    const save=(key,value)=>db.query('insert into droprise_settings values ($1,$2)',[key,JSON.stringify(value)]);
    await save('ymLogisticsDay:'+day,{...scope,items:{x:{logisticsUnits:3,services:{'delivery.json':{grossCents:12000}}}}});
    await save('ymServicesDay:'+day,{...scope,account:{'order_processing.json':500},items:{x:{'placement.json':30000,'boost.json':5000}}});
    const load=()=>loadMarketSummary(db,'droprise','ym',day,day);
    for(const [i,campaignId] of YM_CAMPAIGNS.entries()) {
      assert.equal(marketSummary(await load()).metrics.all.realizationCents,null);
      await save('ymRealization:v1:'+month+':'+campaignId,{clientId:YM_CLIENT,campaignId,month,complete:true,days:i===0?days:{},through:day});
    }
    const before=marketSummary(await load());
    assert.equal(before.metrics.all.realizationCents,200000);
    assert.equal(before.metrics.all.realizationUnits,2);
    assert.equal(before.metrics.all.profitCents,null);
    await db.query('insert into settings values ($1,$2)',['taxRate:moskvin:'+month,JSON.stringify({regime:'usn-income',rate:6,vatRate:0})]);
    await save('inventoryCost:'+day,{version:2,day,direct:true,uncertain:false,items:{x:{average:300,uncertain:false}}});
    const raw=await load(),all=marketSummary(raw),one=marketSummary(raw,new Set(['x']));
    assert.equal(all.metrics.all.costCents,60000);
    assert.equal(all.taxParts[0].cents,-12000);
    assert.equal(all.metrics.all.profitCents,80500);
    assert.equal(one.metrics.all.profitCents,81000);
    assert.equal(one.metrics.all.roi,135);
    assert.equal(one.metrics.all.margin,40.5);
    assert.equal(all.metrics.all.penaltyCents,null);
    assert.equal(all.ads.ratio,null);
    raw.days[day].realization.y={soldCents:10000,returnedCents:0,costUnits:1,amountCents:10000,profit:{unavailable:'Нет себестоимости'}};
    raw.days[day].services.y={'placement.json':500};
    const partial=marketSummary(raw);
    assert.equal(partial.metrics.all.profitCents,80500);
    assert.equal(partial.metrics.all.realizationCents,210000);
    assert.equal(partial.metrics.all.margin,40.25);
    assert.equal(partial.metrics.all.partialProfit,true);
    assert.equal(partial.rows.filter(r=>r.scope==='pending'&&r.code==='y').length,2);
    assert.equal(marketSummary(raw,new Set(['y'])).metrics.all.profitCents,null);
    delete raw.days[day].services;
    assert.equal(marketSummary(raw).metrics.all.profitCents,null);
  } finally {await db.close();}
});

test('ЯМ · очередь реализации проверяет владельца, опрашивает отчёт и выдерживает лимит',async()=>{
  const db=new PGlite();
  try {
  await db.exec('create schema app_private; create table droprise_settings(key text primary key,value jsonb,updated_at timestamptz)');
  await db.exec(await readFile(new URL('../sql/014-finance.sql',import.meta.url),'utf8'));
  await db.query('insert into droprise_settings(key,value) values($1,$2)',['ymCfg',JSON.stringify({apiKey:'test',businessId:1})]);
  const pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
  const read=async key=>(await db.query('select value from droprise_settings where key=$1',[key])).rows[0].value;
  let generated=0,polled=0;
  const campaigns=YM_CAMPAIGNS.map(id=>({id,clientId:YM_CLIENT,business:{id:1},apiAvailability:'AVAILABLE'}));
  const fetcher=async(url,opt)=>{
    if(url.endsWith('/campaigns'))return Response.json({campaigns});
    if(url.includes('goods-realization/generate')) {
      const {month,year,campaignId}=JSON.parse(opt.body);
      assert.equal(month,12);assert.equal(year,2026);assert.equal(campaignId,YM_CAMPAIGNS[generated++]);
      return Response.json({result:{reportId:'abc'}});
    }
    polled++;
    return Response.json({result:{status:'DONE',subStatus:'NO_DATA'}});
  };
  const at=t=>refreshRealization(pool,{fetcher,now:new Date(Date.parse('2026-12-14T08:00:00Z')+t*1000)});
  await at(0);await at(30);assert.equal(polled,0);
  await at(60);await at(120);assert.equal(generated,1);assert.equal(polled,1);
  assert.equal((await read('ymRealization:v1:2026-12:'+YM_CAMPAIGNS[0])).through,'2026-12-13');
  await at(130);assert.equal(generated,2);
  campaigns[1].clientId=999;
  await at(200);assert.equal(polled,1);
  assert.equal((await read('ymRealizationSync')).error,'YM_OWNER_MISMATCH');
  }finally{await db.close();}
});
