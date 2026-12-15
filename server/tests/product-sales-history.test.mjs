import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {loadProductSalesHistory} from '../product-sales-history.mjs';
import {salesPeriods} from '../../src/lib/productSalesHistory.js';

test('Продажи берутся из кабинета Москвина, закрытый отчёт имеет приоритет, пропуски остаются пропусками', async () => {
  const db = new PGlite();
  try {
    await db.exec('create schema app_private; create table droprise_settings(key text primary key, value jsonb)');
    for (const migration of ['003-stock-history.sql','006-logistics-history.sql','008-ozon-finance-pilots.sql']) {
      await db.exec(await readFile(new URL('../sql/' + migration,import.meta.url),'utf8'));
    }
    await db.query("insert into droprise_settings values ('ozCfg',$1)", [JSON.stringify({clientId:'738786'})]);
    await db.query(`insert into app_private.stock_snapshots(project,marketplace,snapshot_day,account_id,started_at,payload)
      values ('droprise','ozon','2026-12-03','738786',now(),$1)`, [JSON.stringify({products:[{offer_id:'05588'},{offer_id:'12345_S'}]})]);
    const snapshot = {
      version:1,
      daily:[{day:'2026-10-01'},{day:'2026-10-02'}],
      products:[
        {code:'05588_S',day:'2026-10-01',sold:2,returned:1,bought:2,unmapped:false},
        {code:'05588_M',day:'2026-10-01',sold:4,unmapped:false},
        {code:'05588_X',day:'2026-10-01',sold:25,unmapped:true},
      ],
    };
    await db.query("insert into app_private.ozon_finance_pilots(project,account_id,month,payload) values ('droprise','738786','2026-10-01',$1)", [JSON.stringify(snapshot)]);
    const insertHistory = async (date, items, accountId = '738786', version = 3) => {
      await db.query("insert into app_private.ozon_logistics_days(project,accrual_day,payload) values ('droprise',$1,$2)", [
        date,JSON.stringify({items,accountId,v:version}),
      ]);
    };
    await insertHistory('2026-10-01',{'05588':{soldUnits:100}});
    await insertHistory('2026-11-02',{'05588':{soldUnits:7,returnedUnits:3}},'738786',4);
    await insertHistory('2026-11-03',{},'738786',5);
    await insertHistory('2026-11-04',{'05588':{soldUnits:999}},'another-account');
    await insertHistory('2026-11-06',{'05588':{units:5}},'738786',1);
    await insertHistory('2026-12-01',{'05588':{soldUnits:999}});
    const report = await loadProductSalesHistory(db,'05588','2026-12-03');
    assert.deepEqual(report,{
      from:'2026-06-01',to:'2026-11-30',
      days:{'2026-10-01':6,'2026-10-02':0,'2026-11-02':7,'2026-11-03':0},
    });
    assert.deepEqual((await loadProductSalesHistory(db,'12345_S','2026-12-03')).days,{
      '2026-10-01':0,'2026-10-02':0,'2026-11-02':0,'2026-11-03':0,
    });
    assert.deepEqual((await loadProductSalesHistory(db,'99999','2026-12-03')).days,{});
    await db.query("update droprise_settings set value=$1 where key='ozCfg'", [JSON.stringify({clientId:'another-account'})]);
    assert.deepEqual((await loadProductSalesHistory(db,'05588','2026-12-03')).days,{});
  } finally {
    await db.close();
  }
});

test('Одинаковые границы диапазона для недель и месяцев, среднее взвешено по дням с данными', () => {
  const history = {to:'2026-11-30',days:{
    '2026-10-01':3,'2026-10-02':0,'2026-10-05':3,'2026-11-29':10,'2026-11-30':5,
  }};
  const months = salesPeriods(history,2,'month');
  const weeks = salesPeriods(history,2,'week');
  assert.equal(weeks[0].from,months[0].from);
  assert.equal(weeks.at(-1).to,months.at(-1).to);
  assert.equal(months[0].average,2);
  assert.equal(weeks[0].average,1.5);
  assert.equal(weeks[0].covered,2);
  assert.equal(weeks[1].from,'2026-10-05');
  assert.equal(weeks[2].average,null);
  assert.equal(weeks.at(-1).average,5);
  assert(weeks.at(-1).partial);
  assert.equal(salesPeriods({to:'2024-02-29',days:{}},2,'month').at(-1).days,29);
});
