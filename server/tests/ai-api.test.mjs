import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../app.mjs';
import {issueGrant,revokeGrant} from '../scripts/ai-access.mjs';
import {YM_CLIENT,YM_CAMPAIGNS} from '../yandex-scope.mjs';
import {financeDays} from '../wb-rnp.mjs';

const origin='https://test.invalid', day='2026-11-25', project='droprise',email='reader@example.test';
const range='&from='+day+'&to='+day;
const logs=[], db=new PGlite();
const pool={connect:async()=>({query:(...args)=>db.query(...args),release(){}}),query:(...args)=>db.query(...args)};
const options={origin,pool,serviceKey:'test-only'.repeat(5),logger:{info:(_,data)=>logs.push(data),error:(_,data)=>console.error(data)}};
const app=createApp({...options,aiEnabled:true});
const grant=(scopes,markets=[],extra={})=>issueGrant(db,{email,project,scopes,markets,days:2,...extra});
const call=(path,key={},method='GET',handler=app)=>handler(new Request(origin+'/api/ai/'+path,{
  method,headers:key.token?{Authorization:'Bearer '+key.token}:{}}));
const get=async(path,key)=>{
  const response=await call(path,key);
  const data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(JSON.stringify(data),/HIDDEN|apiKey|token_hash|costCents|taxCents|accountId/);
  return data;
};
const setting=(key,value)=>db.query('insert into droprise_settings values ($1,$2)',[key,JSON.stringify(value)]);
before(async()=>{
  for (const name of ['001-core','003-stock-history','004-price-history','006-logistics-history','008-buyer-price-history',
    '009-ozon-sale-costs','010-ozon-buyout-days','012-ai-read','014-finance'])
    await db.exec(await readFile(new URL('../sql/'+name+'.sql',import.meta.url),'utf8'));
  await db.query('insert into allowed_emails values ($1)',[email]);
  await db.query("insert into app_private.users(id,email,password_hash) values(gen_random_uuid(),$1,'HIDDEN')",[email]);
  await db.exec(`
    insert into droprise_products values ('10000000-0000-0000-0000-000000000001','{"code":"001","name":"Кабель","wb":42,"cost":"HIDDEN"}'),
      (gen_random_uuid(),'{"code":"002","name":"Мышь"}'),(gen_random_uuid(),'{"code":"003","deletedAt":"2026","name":"HIDDEN"}');
    insert into droprise_jobs values ('1','{"title":"Приёмка","assignees":["p2","p1"],"comment":"HIDDEN","done":true}'),
      ('2','{"title":"HIDDEN","assignee":"p1","assignees":["p2"]}'),('3','{"title":"HIDDEN","assignee":"p1","deletedAt":"2026"}');
    insert into products values (gen_random_uuid(),'{"code":"001","name":"HIDDEN"}');
  `);
  await db.query("insert into settings values ('profiles',$1)",[JSON.stringify([{id:'p1',email},{id:'p2',email:'other@example.test'}])]);
  await db.query('insert into jobs values ($1,$2)',['m1',JSON.stringify({title:'HIDDEN',assignee:'p1'})]);
  await setting('profiles',[{id:'p2',email}]); // локальная запись не подменяет общий профиль
  await setting('purchaseBatches',[{id:'b1',name:'Декабрь',status:'draft',payments:['HIDDEN'],
    items:[{productId:'10000000-0000-0000-0000-000000000001',qty:'7',priceCny:'22.5',link:'HIDDEN'}]},
    {id:'b2',name:'HIDDEN',items:[{qty:10}]}]);
  await setting('purchaseBatchArchive:b2','2026');
});
after(async()=>db.close());

test('Ключ отделён от веб-сессии, проект и разрешения обязательны, доступ отзывается',async()=>{
  const key=await grant(['products']);
  const path='products?project=droprise';
  assert.equal((await call(path,key,'GET',createApp(options))).status,404);
  assert.equal((await call(path)).status,401);
  assert.equal((await call(path,{token:options.serviceKey})).status,401);
  assert.equal((await call(path+'&token='+key.token)).status,401);
  for (const method of ['POST','PATCH','DELETE','PUT']) assert.equal((await call(path,key,method)).status,405);
  for (const url of ['tasks?project=droprise','products?project=melori','rnp?project=droprise'])
    assert.equal((await call(url,key)).status,403);
  for (const query of ['&limit=101','&offset=-1','&project=melori','&sql=select','&code='])
    assert.equal((await call(path+query,key)).status,400);
  const result=await get(path+'&limit=1',key);
  assert.deepEqual(result.items,[{code:'001',name:'Кабель'}]);
  assert.equal(result.nextOffset,1);
  assert.equal((await get(path+'&offset=1',key)).items.length,1);
  assert.equal((await app(new Request(origin+'/api/data/query',{method:'POST',
    headers:{authorization:'Bearer '+key.token,'content-type':'application/json'},body:'{}'}))).status,401);
  await db.exec('update app_private.users set disabled=true');
  assert.equal((await call(path,key)).status,401);
  await db.exec('update app_private.users set disabled=false');
  assert.ok(await revokeGrant(db,key.id));
  assert.equal((await call(path,key)).status,401);
  assert.ok(logs.some(e=>e.grant===key.id && e.status===200));
  assert.ok(!JSON.stringify(logs).includes(key.token));
});

test('Срок, отзыв по списку сотрудников, ограничение частоты и режим PostgreSQL',async()=>{
  const key=await grant(['products']);
  const path='products?project=droprise';
  const statements=[];
  const guarded=createApp({...options,aiEnabled:true,pool:{connect:async()=>({
    query:async(sql,params)=>{
      statements.push(sql);
      if(sql.includes('ai_read_grants')) {
        const check=await db.query('show transaction_read_only');
        assert.equal(check.rows[0].transaction_read_only,'on');
      }
      return db.query(sql,params);
    },release(){}
  })}});
  assert.equal((await call(path,key,'GET',guarded)).status,200);
  assert.equal(statements.at(-1),'ROLLBACK');
  await db.query('delete from allowed_emails where email=$1',[email]);
  assert.equal((await call(path,key)).status,401);
  await db.query('insert into allowed_emails values ($1)',[email]);
  for (let n=0;n<30;n++) assert.equal((await call(path,key)).status,200);
  assert.equal((await call(path,key)).status,429);
  await db.query("update app_private.ai_read_grants set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=$1",[key.id]);
  assert.equal((await call(path,key)).status,401);
});

test('Задачи только своего профиля, закупки без архива и платежей',async()=>{
  const key=await grant(['tasks','purchases']);
  const tasks=await get('tasks?project=droprise',key);
  assert.deepEqual(tasks.items,[{id:'1',title:'Приёмка',stage:'done',date:null}]);
  assert.equal((await call('tasks?project=droprise&assignee=p2',key)).status,400);
  assert.equal((await call('tasks?project=melori',key)).status,403);
  const profiles=(await db.query("select value from settings where key='profiles'")).rows[0].value;
  for (const extra of [{id:'p1',email:'other@example.test'},{id:'p3',email}]) {
    await db.query("update settings set value=$1 where key='profiles'",[JSON.stringify([...profiles,extra])]);
    assert.equal((await call('tasks?project=droprise',key)).status,403);
  }
  await db.query("update settings set value=$1 where key='profiles'",[JSON.stringify(profiles)]);
  const batches=await get('purchases?project=droprise&code=001',key);
  const priced=await get('purchases?project=droprise&code=001',await grant(['purchases','costs']));
  assert.equal(priced.items[0].purchasePriceCny,22.5);
  assert.deepEqual(batches.items,[{batch:'Декабрь',status:'draft',code:'001',units:7}]);
});

test('WB · права, охват периода, артикул и остатки',async()=>{
  const key=await grant(['summary','rnp','stocks'],['wb']);
  await setting('wbAbcOrders:v1',{from:day,to:day,counts:{['42:'+day]:2},sellerCents:{['42:'+day]:240000}});
  const path='summary?project=droprise&market=wb';
  for (const invalid of ['&from=2026-02-31&to=2026-03-01','&from=2026-01-01&to=2026-02-01'])
    assert.equal((await call(path+invalid,key)).status,400);
  assert.equal((await call(path.replace('wb','ym')+range,key)).status,403);
  const result=await get(path+range+'&code=001',key);
  assert.equal(result.totals.orders,2);
  assert.equal(result.totals.orderAmount,2400);
  assert.equal(result.totals.buyouts,null);
  assert.ok(result.partial);
  assert.ok(!('adSpend' in result.totals) && !('profit' in result.totals));
  const history=await get('rnp?project=droprise&market=wb&from=2026-11-24&to='+day,key);
  assert.equal(history.days[0].orders,null);
  assert.equal(history.days[1].orders,2);
  assert.equal(history.coverage.orderDays,1);
  const sale={rrdId:1,nmId:42,rrDate:day,currency:'RUB',sellerOperName:'Продажа',docTypeName:'Продажа',
    quantity:1,retailAmount:1000,forPay:800,deliveryService:0,paidStorage:0,paidAcceptance:0,
    penalty:0,deduction:0,additionalPayment:0,cashbackAmount:0,cashbackCommissionChange:0,cashbackDiscount:0};
  await setting('wbFinanceDay:'+day,financeDays([sale])[day]);
  await setting('inventoryCost:'+day,{version:2,day,direct:true,uncertain:false,items:{'001':{average:300,uncertain:false}}});
  await db.query("insert into settings values('taxRate:kapitin:2026-11',$1)",[JSON.stringify({regime:'usn-income',rate:6,vatRate:0})]);
  await setting('wbFunnelDay:'+day,{complete:true,spendComplete:true,items:{42:{spendCents:5000}}});
  const ads=await get('ads?project=droprise&market=wb'+range,await grant(['ads'],['wb']));
  assert.equal(ads.totals.adSpend,50);
  assert.equal(ads.days[0].adSpend,50);
  await db.exec(`insert into app_private.finance_sources values ('a','droprise','wb','HIDDEN','daily'),
    ('b','melori','wb','HIDDEN','private')`);
  const full=await get(path+range+'&code=001',await grant(['summary','ads','profit'],['wb']));
  assert.equal(full.totals.profit,390);
  assert.deepEqual(full.reconciliation.map(x=>x.source),['daily']);
  assert.ok(!('reconciliation' in ads));
  assert.equal(full.totals.roiPct,130);
  assert.equal(full.totals.drrPct,5);
  await db.query("insert into app_private.stock_snapshots values('droprise','wb',$1,'test',now(),now(),$2)",
    [day,JSON.stringify({rows:[{nmId:42,quantity:4},{nmId:77,quantity:1}]})]);
  const stock=await get('stocks?project=droprise&market=wb&day='+day,key);
  assert.deepEqual(stock.items,[{code:'001',units:4}]);
  assert.equal(stock.unmapped,1);
});

test('ЯМ · сумма до скидки, нет выдуманных выкупов и прибыли',async()=>{
  await setting('ymOrderCache:v1',{complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:day});
  await setting('ymDay:'+day,{day,complete:true,dateBasis:'order-created',items:{
    '001':{orders:3,priceUnits:3,orderSumCents:9900,sales:1,feeCents:50}}});
  const key=await grant(['summary','profit','ads'],['ym']);
  const result=await get('summary?project=droprise&market=ym'+range,key);
  assert.equal(result.totals.orderAmount,99);
  assert.equal(result.totals.buyouts,1);
  assert.equal(result.totals.buyoutAmount,null);
  assert.equal(result.totals.profit,null);
  assert.equal(result.adBasis,'Только буст продаж');
});

test('Ozon · заказ и выкуп раздельно, без записи цен, без запроса в кабинет',async()=>{
  const key=await grant(['summary','ads','profit'],['ozon']);
  await setting('ozCfg',{clientId:'738786',apiKey:'HIDDEN'});
  await setting('ozSum',{dailyProducts:{[day]:{'001':{orders:2,orderSum:400}}}});
  await db.query("insert into app_private.ozon_buyer_price_cache(project,key,payload) values ('droprise',$1,$2)",
    ['ozBuyerDay:'+day,JSON.stringify({day,version:1,accountId:'738786',items:{'001':{units:2}}})]);
  await db.query("insert into app_private.ozon_logistics_days(project,accrual_day,payload) values ('droprise',$1,$2)",
    [day,JSON.stringify({accountId:'738786',source:'/v1/finance/accrual/by-day',accruals:[]})]);
  const result=await get('summary?project=droprise&market=ozon'+range,key);
  assert.equal(result.totals.orders,2);
  assert.equal(result.totals.orderAmount,400);
  assert.equal(result.totals.buyouts,0);
  const second='2026-11-26';
  await db.query("insert into app_private.ozon_buyer_price_cache(project,key,payload) values ('droprise',$1,$2)",
    ['ozBuyerDay:'+second,JSON.stringify({day:second,version:1,accountId:'738786',items:{'001':{units:3,sellerSumCents:null}}})]);
  const partial=await get('summary?project=droprise&market=ozon&from='+day+'&to='+second,key);
  assert.equal(partial.totals.orders,5);
  assert.equal(partial.totals.orderAmount,null);
  assert.equal(partial.coverage.pricedOrderDays,1);
  assert.equal(partial.partial,true);
  const summaryOrders={'001':{units:3,cancelledUnits:1,sellerSumCents:60000},'002':{units:1,cancelledUnits:1,sellerSumCents:8000}};
  await db.query("update app_private.ozon_buyer_price_cache set payload=jsonb_set(payload,'{summaryOrders}',$1::jsonb) where project='droprise' and key=$2",
    [JSON.stringify(summaryOrders),'ozBuyerDay:'+day]);
  const gross=await get('summary?project=droprise&market=ozon'+range,key);
  assert.equal(gross.totals.orders,4);
  assert.equal(gross.totals.orderAmount,680);
  const net=await get('rnp?project=droprise&market=ozon'+range,await grant(['rnp'],['ozon']));
  assert.equal(net.days[0].orders,2);
  assert.equal(net.days[0].orderAmount,400);
  const ad=await get('ads?project=droprise&market=ozon'+range,await grant(['ads'],['ozon']));
  assert.deepEqual(Object.keys(ad.totals),['adSpend']);
  assert.equal(ad.days.length,1);
  assert.equal((await db.query('select * from app_private.ozon_sale_costs')).rows.length,0);
});

test('Себестоимость и закупочная цена требуют отдельного права',async()=>{
  await db.exec(await readFile(new URL('../sql/015-ai-costs.sql',import.meta.url),'utf8'));
  const path='costs?project=droprise&code=06279';
  assert.equal((await call(path,await grant(['products','purchases']))).status,403);
  const key=await grant(['costs']);
  assert.equal((await call('costs?project=melori',key)).status,403);
  await db.exec(`insert into droprise_products values(gen_random_uuid(),'{"code":"06279","purchase":{"priceCny":"23,5","link":"HIDDEN"}}')`);
  assert.equal((await get(path,key)).items[0].unitCostRub,null);
  await setting('inventoryCost:2026-12-23',{day:'2026-12-23',direct:true,version:2,items:{'06279':{average:825.126,layers:[{price:800,receipt:'HIDDEN',moment:'2026-12-20 09:00:00'}]}}});
  assert.deepEqual((await get(path,key)).items,[{code:'06279',unitCostRub:825.13,purchasePriceCny:23.5,latestReceiptPriceRub:800,receiptDay:'2026-12-20'}]);
});

test('Калькулятор доступен только с отдельным правом, проверяет проект, площадку и цель',async()=>{
  await db.exec(await readFile(new URL('../sql/016-ai-calculator.sql',import.meta.url),'utf8'));
  const scopes=['summary','profit','costs','ads'];
  const path='calculator?project=droprise&code=06279&market=ozon';
  assert.equal((await call(path,await grant(scopes,['ozon']))).status,403);
  const key=await grant([...scopes,'calculator'],['ozon']);
  assert.equal((await call(path.replace('ozon','wb'),key)).status,403);
  assert.equal((await call(path.replace('droprise','melori'),key)).status,403);
  for(const p of ['price=100&targetMargin=10','targetMargin=100','price=-1','targetRoi=NaN','cost=0'])
    assert.equal((await call(path+'&'+p,key)).status,400);
  const r=await get(path+'&targetMargin=20&commission=20&cost=500&logistics=100&spp=0&drr=0&tax=0&acquiring=0',key);
  assert.equal(r.priceBeforeSppRub,1000);
  assert.equal(r.profitRub,200);
});
