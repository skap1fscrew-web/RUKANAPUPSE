import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadMarketSummary} from '../market-summary.mjs';
import {financeDays} from '../wb-rnp.mjs';
import {marketSummary} from '../../src/lib/marketSummary.js';
import {YM_CLIENT,YM_CAMPAIGNS} from '../yandex-scope.mjs';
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
      const empty=marketSummary(await loadMarketSummary(db,project,'wb','2026-11-24','2026-11-24'));
      assert.equal(empty.stats.sales.units,null);
      assert.equal(empty.stats.orders.cents,null);
      assert.equal(empty.metrics.all.profitCents,null);
    }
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
