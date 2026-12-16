import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {liveJournalDay,loadOzonFinanceJournal,summarizeOzonJournal} from '../ozon-finance-journal.mjs';
import {enrichBuyoutSellerPrices,fetchOzonBuyoutDay,syncBuyoutProject} from '../ozon-buyout-history.mjs';
import {journalCategory} from '../ozon-journal-categories.mjs';

const rub = amount => ({amount:String(amount),currency:'RUB'});
const first='2026-12-01', second='2026-12-02', today='2026-12-03';
const finance=(id,day,cents,extra)=>({accrual_id:id,date:day,unit_number:'111-222-1',total_amount:rub(cents),...extra});
const purchase=(id,day,sku,quantity,price,commission,posting='111-222-1',sellerPrice=price)=>finance(id,day,price+commission,{
  unit_number:posting,
  posting:{products:[{sku,quantity,commission:{sale_amount:rub(price),sale_price:rub(price),seller_price:rub(sellerPrice),
    sale_commission:rub(commission),coinvestment:rub(0),bonus:rub(0)}}]},
});

test('Лимит Ozon останавливает запросы выкупов до Retry-After и не записывает пустые дни',async t=>{
  const fetcher=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:429,headers:{'retry-after':'718'}}));
  const db={query:async sql=>{
    if(sql.includes('ozCfg'))return {rows:[{value:{clientId:'738786',apiKey:'test'}}]};
    if(sql.includes('max(month)'))return {rows:[{month:null}]};
    if(sql.includes('app_private.finance_'))return {rows:[]};
    if(sql.includes('with history'))return {rows:[{day:first},{day:second}]};
    throw Error('unexpected query');
  }};
  const retry=new Map(),start=Date.now();
  for(let i=0;i<2;i++)await syncBuyoutProject(db,'droprise',today,retry,new AbortController().signal,{error(){}});
  assert.equal(fetcher.mock.callCount(),1);
  assert.ok(retry.get('limit:738786')>=start+718000);
});

test('Догрузка цен выкупа за период сохраняет начисления и требует точного совпадения',()=>{
  const purchase={posting:'111-222-1',sku:'22',units:2,cents:450000};
  const refund={...purchase,cents:-225000,units:1};
  const ambiguous={...purchase,sku:'33'};
  const priced={...purchase,sku:'44',beforeSppCents:750000};
  const unmatched={...purchase,sku:'55'};
  const days=[{day:first,entries:[purchase,ambiguous,priced,unmatched]},{day:second,entries:[refund]}];
  const entries=[{...purchase,beforeSppCents:900000},{...refund,beforeSppCents:-450000},
    {...ambiguous,beforeSppCents:800000},{...ambiguous,beforeSppCents:850000},
    {...priced,beforeSppCents:900000},{...unmatched,cents:440000,beforeSppCents:800000}];
  assert.deepEqual(enrichBuyoutSellerPrices(days,entries),[
    {...days[0],updated:[{...purchase,beforeSppCents:900000},ambiguous,priced,unmatched]},
    {...days[1],updated:[{...refund,beforeSppCents:-450000}]},
  ]);
});

test('Статья определяется видом начисления независимо от привязки и источника данных',()=>{
  const accrue=(id,type,amount)=>finance(id,first,amount,{non_item_fee:{type_id:type}});
  const delivery=finance(1,first,-80,{posting:{products:[{sku:22,quantity:1,delivery:{services:[
    {type_id:98,accrued:rub(-65)},{type_id:45,accrued:rub(-15)},
  ]}}]}});
  const day=liveJournalDay({day:first,accruals:[delivery,accrue(2,12,-200),accrue(3,3,-90),
    accrue(4,52,-500),accrue(5,57,20),accrue(6,123456,-1)]},new Map([['22','05532']]),null,new Map());
  assert.deepEqual(day.rows.map(row=>[row.scope,journalCategory(row)]),[
    ['item','logistics'],['item','logistics'],['account','logistics'],['pending','ads'],
    ['account','services'],['account','other'],['pending','other'],
  ]);
  assert.equal(journalCategory({kind:'other',title:'Обработка возвратов'}),'logistics');
  assert.equal(journalCategory({kind:'realization',title:'Баллы за скидки'}),'sales');
});

test('Показатели продаж и расходов учитывают возвраты, архив и корректировки штрафов',()=>{
  const code='04878';
  const item=(kind,title,cents,typeId)=>({kind,title,cents,typeId,scope:'item',code,day:first});
  const rows=[
    item('sale','Реализация',900000),item('refund','Возврат продажи',-250000),
    item('realization','Реализация с учётом возвратов',150000),item('realization','Баллы за скидки',5000),
    item('buyout','Выкупы маркетплейсом',200000),item('logistics','Обратная логистика',-30000,59),
    item('logistics','Логистика',-90000),item('other','Подписка',-15000,52),
    item('other','Превышение индекса ошибок',-7000,93),item('other','Превышение индекса ошибок',2000),
    {kind:'account',title:'Отгрузка в нерекомендованный слот',typeId:94,cents:-4000,scope:'account',day:first},
  ];
  const sales=[
    {code,cents:900000,units:3},{code,cents:-250000,units:1},
    {code,cents:150000,archive:true,sold:2,returned:1},
    {code,cents:200000,units:2,kind:'buyout',beforeSppCents:400000},
  ].map(sale=>({...sale,day:first}));
  const report=summarizeOzonJournal([{day:first,rows,sales}],first,first,first,today,new Map(),new Map());
  const {metrics:{all,items},products:[product]}=report;
  assert.equal(items.profitCents,null);
  assert.equal(all.realizationCents,1200000);
  assert.equal(all.realizationUnits,5);
  assert.equal(product.metrics.realizationCents,all.realizationCents);
  assert.equal(product.metrics.realizationUnits,all.realizationUnits);
  assert.equal(all.averageLogisticsCents,40000);
  assert.equal(all.penaltyCents,-9000);
  assert.equal(items.penaltyCents,-5000);
  assert.equal(product.metrics.penaltyCents,items.penaltyCents);
  assert.equal(product.metrics.averageLogisticsCents,all.averageLogisticsCents);
  const unknown=summarizeOzonJournal([{day:first,rows,sales:[{day:first,code,cents:900000,units:null}]}],
    first,first,first,today,new Map(),new Map());
  assert.equal(unknown.metrics.all.realizationUnits,null);
  assert.equal(unknown.metrics.all.averageLogisticsCents,null);
});

test('Журнал сверяет сальдо с Ozon, сохраняет себестоимость продажи, сторнирует возврат и помечает неполную прибыль',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create schema app_private;
      create table droprise_settings(key text primary key,value jsonb);
      create table settings(key text primary key,value jsonb);
      create table app_private.stock_snapshots(project text,marketplace text,account_id text,snapshot_day date,payload jsonb);
      create table app_private.ozon_logistics_days(project text,accrual_day date,updated_at timestamptz,payload jsonb);
      insert into droprise_settings values ('ozCfg','{"clientId":"738786","perfId":"test"}');
      insert into settings values ('ozCfg','{"clientId":"2175209"}'),('taxRate:moskvin:2026-12','{"regime":"ausn-income","rate":8,"vatRate":0}');
      insert into app_private.stock_snapshots values ('droprise','ozon','738786','2026-12-01',
        '{"products":[{"offer_id":"05532","sku":22,"name":"Наушники"},{"offer_id":"05522","sku":33}]}');
    `);
    await db.exec(await readFile(new URL('../sql/009-ozon-sale-costs.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../sql/010-ozon-buyout-days.sql',import.meta.url),'utf8'));
    const snapshot=(day,average)=>({version:2,day,direct:true,uncertain:false,items:{'05532':{average,uncertain:false}}});
    const setting=(key,value)=>db.query(`insert into droprise_settings values($1,$2) on conflict(key) do update set value=excluded.value`,[key,JSON.stringify(value)]);
    await setting('inventoryCost:'+first,snapshot(first,1000));
    await setting('inventoryCost:'+second,snapshot(second,1900));
    await setting('ozAdDay:'+first,{complete:true,scope:'SKU',bySku:{22:55}});
    const buyoutDay=(day,entries=[],account='738786')=>db.query(`
      insert into app_private.ozon_buyout_days(project,account_id,operation_day,entries) values ('droprise',$1,$2,$3)
      on conflict (project,account_id,operation_day) do update set entries=excluded.entries
    `,[account,day,JSON.stringify(entries)]);
    const dayData=async(day,accruals)=>{
      await db.query(`insert into app_private.ozon_logistics_days values ('droprise',$1,now(),$2)`,
        [day,JSON.stringify({accountId:'738786',source:'/v1/finance/accrual/by-day',accruals})]);
      await buyoutDay(day);
    };
    await dayData(first,[purchase(1,first,22,2,5000,-1000,undefined,6500),finance(2,first,-60,{non_item_fee:{type_id:41}}),
      finance(3,first,-100,{non_item_fee:{type_id:12}})]);
    await dayData(second,[purchase(4,second,22,1,-2500,500,undefined,-3250),purchase(5,second,33,1,700,-200,'111-222-2')]);
    const original=await loadOzonFinanceJournal(db,'droprise',first,first,{today});
    assert.equal(original.rows.reduce((sum,row)=>sum+row.cents,0),384000);
    assert.equal(original.rows.find(row=>row.scope==='pending').cents,-500);
    assert.equal(original.rows.find(row=>row.scope==='account').cents,-10000);
    assert.equal(original.rows.find(row=>row.scope==='account').category,'logistics');
    assert.equal(original.metrics.all.profitCents,144000);
    assert.equal(original.taxParts.reduce((sum,row)=>sum+row.cents,0),-original.metrics.all.taxCents);
    assert.equal(original.metrics.all.partial,false);
    assert.equal(original.costParts[0].fixed,true);

    await setting('inventoryCost:'+first,snapshot(first,1800));
    const returned=await loadOzonFinanceJournal(db,'droprise',second,second,{today});
    const returnCost=returned.costParts.find(row=>row.cents<0);
    assert.equal(returnCost.costCents,-100000);
    assert.equal(returnCost.saleDay,first);
    assert.equal(returnCost.sourceDay,first);
    assert.equal(returned.metrics.all.profitCents,null);
    assert.equal(returned.dailyMetrics[second].profitCents,null);
    assert.equal(returned.metrics.all.partial,true);
    assert.equal(returned.metrics.all.missingCost,1);
    assert.equal(returned.metrics.all.accrualsCents,-200000);
    assert.equal(returned.metrics.all.excludedAccrualsCents,50000);
    assert.equal(returned.metrics.all.margin,null);

    const joint=await loadOzonFinanceJournal(db,'droprise',first,second,{today});
    assert.equal(joint.metrics.all.profitCents,null);
    assert.equal(joint.metrics.all.costCents,100000);
    assert.equal(joint.metrics.all.roi,null);
    assert.equal(joint.metrics.all.beforeSppCents,325000);
    assert.equal(joint.metrics.all.margin,null);
    assert.equal(joint.products.find(row=>row.code==='05532').metrics.beforeSppCents,325000);
    assert.equal(joint.metrics.all.realizationBeforeSppCents,395000);
    assert.equal(joint.costParts.find(row=>row.sku==='33').included,false);
    assert.equal(joint.costParts.find(row=>row.sku==='33').costStatus,'no-cost-snapshot');
    assert.equal(joint.costParts.find(row=>row.sku==='33').exclusion,'missing-operation-cost');
    assert.equal(joint.costParts.filter(row=>row.included).reduce((sum,row)=>sum+row.costCents,0),joint.metrics.all.costCents);
    assert.deepEqual(joint.taxParts.map(row=>[row.code,row.day,row.cents]),[['05532',first,-40000],['05532',second,20000]]);
    const other=await loadOzonFinanceJournal(db,'melori',first,second,{today});
    assert.deepEqual(other.rows,[]);
    assert.deepEqual(other.missingDays,[first,second]);
    assert.equal(other.metrics.all.profitCents,null);

    const saleDay='2026-12-04', returnDay='2026-12-05', after='2026-12-07';
    const posting='111-333-2';
    await dayData(saleDay,[purchase(7,saleDay,22,1,2500,-500,posting),purchase(8,saleDay,22,1,2500,-500,posting)]);
    await dayData(returnDay,[purchase(9,returnDay,22,1,-2500,500,posting)]);
    await db.query(`insert into app_private.ozon_sale_costs values
      ('droprise','738786','7','22',$1,$2,$3,1750,true)`,[posting,saleDay,second]);
    const provisional=await loadOzonFinanceJournal(db,'droprise',saleDay,saleDay,{today:after});
    assert.ok(provisional.costParts.every(row=>!row.fixed&&row.costStatus==='earlier-snapshot'));
    const lockedBefore=(await db.query("select sale_id from app_private.ozon_sale_costs where sale_day=$1",[saleDay])).rows;
    assert.deepEqual(lockedBefore,[{sale_id:'7'}]);
    const uncertainReturn=await loadOzonFinanceJournal(db,'droprise',returnDay,returnDay,{today:after});
    assert.equal(uncertainReturn.costParts[0].costStatus,'ambiguous-sale');
    assert.equal(uncertainReturn.costParts[0].costCents,null);

    await setting('inventoryCost:'+saleDay,snapshot(saleDay,2000));
    const corrected=await loadOzonFinanceJournal(db,'droprise',returnDay,returnDay,{today:after});
    assert.equal(corrected.costParts[0].costCents,-200000);
    assert.equal(corrected.costParts[0].costStatus,'sale-day-snapshot');
    assert.equal(corrected.costParts[0].fixed,true);
    await setting('inventoryCost:'+saleDay,snapshot(saleDay,3100));
    const locked=await loadOzonFinanceJournal(db,'droprise',returnDay,returnDay,{today:after});
    assert.equal(locked.costParts[0].costCents,-200000);

    // Проверяем сторно отдельно за день и с исходной продажей в общем диапазоне.
    const rebookDay='2026-12-08';
    const reversal=(id,day,sign,number,delivery=115)=>{
      const op=purchase(id,day,22,1,9500*sign,-4275*sign,number);
      op.posting.products[0].delivery={services:[{type_id:32,accrued:rub(-delivery*sign)}],total_accrued:rub(-delivery*sign)};
      op.total_amount=rub((5225-delivery)*sign);
      return op;
    };
    await setting('inventoryCost:'+rebookDay,snapshot(rebookDay,2200));
    await db.query(`update app_private.ozon_logistics_days set payload=jsonb_set(payload,'{accruals}',(payload->'accruals')||$1::jsonb) where accrual_day=$2`,
      [JSON.stringify([reversal(41,returnDay,1,'p1'),reversal(42,returnDay,1,'p2')]),returnDay]);
    await dayData(rebookDay,[reversal(43,rebookDay,-1,'p1'),reversal(44,rebookDay,1,'p1'),
      reversal(45,rebookDay,-1,'p2',114),reversal(46,rebookDay,1,'p2')]);
    for (const start of [rebookDay,returnDay]) {
      const rebill=await loadOzonFinanceJournal(db,'droprise',start,rebookDay,{today:'2026-12-09',readOnly:true});
      const parts=rebill.costParts.filter(x=>x.day===rebookDay);
      assert.equal(parts.find(x=>x.ref==='43').saleDay,returnDay);
      assert.equal(parts.find(x=>x.ref==='43').costCents,-310000);
      assert.equal(parts.find(x=>x.ref==='44').costCents,220000);
      const mismatch=parts.find(x=>x.ref==='45');
      assert.equal(mismatch.substitutionReason??mismatch.costStatus,'ambiguous-sale');
    }

    const buyoutPosting='112-334-1';
    const buyoutResponse=(amount,quantity,number=buyoutPosting)=>({products:[{
      posting_number:number,sku:22,offer_id:'05532_blue',name:'Наушники',quantity,amount,seller_price_per_instance:4500,
    }]});
    const loadBuyout=(day,report)=>fetchOzonBuyoutDay({clientId:'738786',apiKey:'fixture'},day,async(url,request)=>{
      assert.equal(new URL(url).pathname,'/v1/finance/products/buyout');
      assert.deepEqual(JSON.parse(request.body),{date_from:day,date_to:day});
      return Response.json(report);
    });
    await buyoutDay(first,await loadBuyout(first,buyoutResponse(4500,2)));
    await buyoutDay(second,await loadBuyout(second,buyoutResponse(-2250,-1)));
    await buyoutDay(first,await loadBuyout(first,buyoutResponse(90000,1)), '2175209');
    const bought=await loadOzonFinanceJournal(db,'droprise',first,first,{today});
    assert.equal(bought.rows.reduce((sum,row)=>sum+row.cents,0),834000);
    assert.equal(bought.rows.find(row=>row.kind==='buyout').units,2);
    assert.equal(bought.metrics.all.profitCents,198000);
    assert.equal(bought.metrics.all.realizationCents,1400000);
    assert.equal(bought.metrics.all.realizationUnits,4);
    assert.equal(bought.metrics.all.marketplaceBuyoutCents,900000);
    assert.equal(bought.metrics.all.marketplaceBuyoutUnits,2);
    assert.equal(bought.metrics.all.beforeSppCents,1550000);
    assert.equal(bought.metrics.all.margin,198000/1550000*100);
    const refunded=await loadOzonFinanceJournal(db,'droprise',second,second,{today});
    assert.equal(refunded.rows.find(row=>row.kind==='buyoutReturn').cents,-225000);
    assert.equal(refunded.costParts.find(row=>row.posting===buyoutPosting).costCents,-180000);
    assert.equal(refunded.metrics.all.beforeSppCents,-775000);
    assert.equal(refunded.metrics.all.realizationCents,-630000);
    assert.equal(refunded.metrics.all.realizationUnits,-1);
    assert.equal(refunded.metrics.all.marketplaceBuyoutCents,-450000);
    assert.equal(refunded.metrics.all.marketplaceBuyoutUnits,-1);

    const [legacyBuyout]=await loadBuyout(first,buyoutResponse(4500,2));
    delete legacyBuyout.beforeSppCents;
    await buyoutDay(first,[legacyBuyout]);
    const legacy=await loadOzonFinanceJournal(db,'droprise',first,first,{today});
    assert.equal(legacy.metrics.all.profitCents,198000);
    assert.equal(legacy.metrics.all.margin,null);
    assert.equal(legacy.metrics.all.missingBeforeSpp,true);
    assert.equal(legacy.metrics.all.realizationCents,null);
    assert.equal(legacy.metrics.all.marketplaceBuyoutCents,null);
    assert.equal(legacy.metrics.all.marketplaceBuyoutUnits,2);

    await buyoutDay(first,await loadBuyout(first,buyoutResponse(5000,2,'111-222-1')));
    const overlap=await loadOzonFinanceJournal(db,'droprise',first,first,{today});
    assert.equal(overlap.rows.reduce((sum,row)=>sum+row.cents,0),384000);
    assert.deepEqual(overlap.coverage.buyoutMissingDays,[first]);
    assert.equal(overlap.metrics.all.marketplaceBuyoutCents,null);
    assert.equal(overlap.metrics.all.marketplaceBuyoutUnits,null);
    assert.equal(overlap.metrics.all.profitCents,null);

    await setting('ozCfg',{clientId:'738786',apiKey:'fixture'});
    await db.query("update app_private.stock_snapshots set payload=$1 where project='droprise'",[JSON.stringify({products:[
      {offer_id:'04754',sku:3901238031},
      {offer_id:'05532_blue',sku:22,name:'Наушники',image:'https://cdn1.ozone.ru/snapshot.jpg'},
    ]})]);
    const catalogueDay='2026-12-06';
    await dayData(catalogueDay,[purchase(10,catalogueDay,3901238031,1,2000,-400),purchase(11,catalogueDay,22,1,1000,-100)]);
    const calls=[];
    const fetcher=async(url,request)=>{
      calls.push([new URL(url).pathname,request.headers['Client-Id'],JSON.parse(request.body)]);
      return Response.json({items:[
        {offer_id:'05532_blue',name:'Чужое имя'},
        {offer_id:'04754',name:'Huawei FreeLace Lite, зелёные',primary_image:['https://cdn1.ozone.ru/04754.jpg']},
      ]});
    };
    const report=await loadOzonFinanceJournal(db,'droprise',catalogueDay,catalogueDay,{today:after,fetcher});
    assert.deepEqual(calls,[['/v3/product/info/list','738786',{offer_id:['04754']}]]);
    const [external,known]=report.products;
    assert.equal(external.code,'04754');
    assert.equal(external.name,'Huawei FreeLace Lite, зелёные');
    assert.equal(external.image,'https://cdn1.ozone.ru/04754.jpg');
    assert.equal(external.accruals,160000);
    assert.equal(known.name,'Наушники');
    assert.equal(known.image,'https://cdn1.ozone.ru/snapshot.jpg');
    const cached=await loadOzonFinanceJournal(db,'droprise',catalogueDay,catalogueDay,{today:after,fetcher});
    assert.equal(calls.length,1);
    assert.equal(cached.products[0].image,external.image);
  } finally {await db.close();}
});
