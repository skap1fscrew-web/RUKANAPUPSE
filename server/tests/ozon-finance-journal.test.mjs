import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {loadOzonFinanceJournal} from '../ozon-finance-journal.mjs';

const rub = amount => ({amount:String(amount),currency:'RUB'});
const first='2026-12-01', second='2026-12-02', today='2026-12-03';
const finance=(id,day,cents,extra)=>({accrual_id:id,date:day,unit_number:'111-222-1',total_amount:rub(cents),...extra});
const purchase=(id,day,sku,quantity,price,commission,posting='111-222-1')=>finance(id,day,price+commission,{
  unit_number:posting,
  posting:{products:[{sku,quantity,commission:{sale_amount:rub(price),sale_price:rub(price),
    sale_commission:rub(commission),coinvestment:rub(0),bonus:rub(0)}}]},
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
    const snapshot=(day,average)=>({version:2,day,direct:true,uncertain:false,items:{'05532':{average,uncertain:false}}});
    const setting=(key,value)=>db.query(`insert into droprise_settings values($1,$2) on conflict(key) do update set value=excluded.value`,[key,JSON.stringify(value)]);
    await setting('inventoryCost:'+first,snapshot(first,1000));
    await setting('inventoryCost:'+second,snapshot(second,1900));
    await setting('ozAdDay:'+first,{complete:true,scope:'SKU',bySku:{22:55}});
    const dayData=(day,accruals)=>db.query(`insert into app_private.ozon_logistics_days values ('droprise',$1,now(),$2)`,
      [day,JSON.stringify({accountId:'738786',source:'/v1/finance/accrual/by-day',accruals})]);
    await dayData(first,[purchase(1,first,22,2,5000,-1000),finance(2,first,-60,{non_item_fee:{type_id:41}}),
      finance(3,first,-100,{non_item_fee:{type_id:12}})]);
    await dayData(second,[purchase(4,second,22,1,-2500,500),purchase(5,second,33,1,700,-200,'111-222-2')]);
    const original=await loadOzonFinanceJournal(db,'droprise',first,first,{today});
    assert.equal(original.rows.reduce((sum,row)=>sum+row.cents,0),384000);
    assert.equal(original.rows.find(row=>row.scope==='pending').cents,-500);
    assert.equal(original.rows.find(row=>row.scope==='account').cents,-10000);
    assert.equal(original.metrics.all.profitCents,144000);
    assert.equal(original.metrics.all.partial,false);
    assert.equal(original.costParts[0].fixed,true);

    await setting('inventoryCost:'+first,snapshot(first,1800));
    const returned=await loadOzonFinanceJournal(db,'droprise',second,second,{today});
    const returnCost=returned.costParts.find(row=>row.cents<0);
    assert.equal(returnCost.costCents,-100000);
    assert.equal(returnCost.saleDay,first);
    assert.equal(returnCost.sourceDay,first);
    assert.equal(returned.metrics.all.profitCents,-80000);
    assert.equal(returned.metrics.all.partial,true);
    assert.equal(returned.metrics.all.missingCost,1);

    const joint=await loadOzonFinanceJournal(db,'droprise',first,second,{today});
    assert.equal(joint.metrics.all.profitCents,64000);
    assert.equal(joint.metrics.all.costCents,100000);
    assert.equal(joint.metrics.all.roi,64);
    assert.equal(joint.metrics.all.margin,25.6);
    assert.equal(joint.costParts.find(row=>row.sku==='33').included,false);
    assert.equal(joint.costParts.filter(row=>row.included).reduce((sum,row)=>sum+row.costCents,0),joint.metrics.all.costCents);
    const other=await loadOzonFinanceJournal(db,'melori',first,second,{today});
    assert.deepEqual(other.rows,[]);
    assert.deepEqual(other.missingDays,[first,second]);
    assert.equal(other.metrics.all.profitCents,null);
  } finally {await db.close();}
});
