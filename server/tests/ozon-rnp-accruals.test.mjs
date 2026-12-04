import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadOzonRnpAccruals,validOzonRnpAccrualRange} from '../ozon-rnp-accruals.mjs';

const rub = amount => ({amount:String(amount),currency:'RUB'});
const one = '2026-11-30';
const two = '2026-12-01';
const three = '2026-12-02';
const today = '2026-12-03';

test('Окно начислений сверяет суммы по товару, привязывает рекламу и изолирует кабинеты', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema app_private;
      create table droprise_settings(key text primary key, value jsonb);
      create table settings(key text primary key, value jsonb);
      create table app_private.stock_snapshots(project text, marketplace text, account_id text, snapshot_day date,payload jsonb);
      create table app_private.ozon_logistics_days(project text,accrual_day date,updated_at timestamptz,payload jsonb);
      create table app_private.ozon_finance_pilots(project text,account_id text,month date,payload jsonb,loaded_at timestamptz);
      insert into droprise_settings values ('ozCfg','{"clientId":"738786","perfId":"test"}');
      insert into settings values ('ozCfg','{"clientId":"melori-test"}');
    `);
    const productA = {offer_id:'05532_S',sku:11,sources:[{sku:22}]};
    const productB = {offer_id:'05523',sku:33};
    await db.query("insert into app_private.stock_snapshots values ('droprise','ozon','738786',$1,$2)",
      [one,JSON.stringify({products:[productA,productB]})]);
    await db.query("insert into app_private.stock_snapshots values ('droprise','ozon','old',$1,$2)",
      [today,JSON.stringify({products:[{offer_id:'old-code',sku:11}]})]);

    const finance = (id, day, total, rest) => ({accrual_id:id,date:day,unit_number:'111-222-1',total_amount:rub(total),...rest});
    const sale = finance(1,one,385,{
      posting:{products:[{sku:22,commission:{sale_amount:rub(600),sale_commission:rub(-200)},
        delivery:{services:[{type_id:32,accrued:rub(-15)}]}}]},
    });
    const fee = (id,day,type,total) => finance(id,day,total,{non_item_fee:{type_id:type}});
    const recent = async (project,account,day,accruals) => db.query(
      'insert into app_private.ozon_logistics_days values ($1,$2,now(),$3)',
      [project,day,JSON.stringify({accountId:account,source:'/v1/finance/accrual/by-day',accruals})]);
    await recent('droprise','738786',one,[sale,fee(2,one,41,-12),fee(3,one,12,-30),fee(4,one,92,-5)]);
    await recent('droprise','738786',two,[fee(5,two,41,-9),fee(6,two,25,200)]);
    await recent('droprise','previous',three,[]);
    await recent('droprise','738786',today,[]);
    await recent('melori','melori-test',one,[]);
    await db.query('insert into droprise_settings values ($1,$2)',[`ozAdDay:${one}`,JSON.stringify({complete:true,scope:'SKU',bySku:{22:12.34}})]);
    await db.query("insert into droprise_settings values ('ozAd',$1)",[JSON.stringify({
      dayMeta:{[today]:{complete:true,scope:'SKU'}},bySku:{[today]:{22:4.29}},
    })]);
    const result = await loadOzonRnpAccruals(db,'droprise',one,'2026-12-04',today);
    assert.deepEqual(result.codes.sort(),['05523','05532']);
    const first = result.days[one].items['05532'];
    assert.equal(first.amountCents,36766);
    assert.equal(first.lines.logistics.Логистика,-1500);
    assert.equal(first.lines.other['Жалобы покупателей'],-500);
    assert.equal(first.lines.advertising['Оплата за клик · Performance'],-1234);
    assert.equal(result.days[two].incomplete,true);
    assert.equal(result.days[two].notices.length,2);
    assert.deepEqual(result.days[two].items,{});
    assert.equal(result.days[three],undefined);
    assert.equal(result.days[today].items['05532'].amountCents,-429);
    assert.equal(result.days[today].preliminary,true);
    assert.equal(result.days['2026-12-04'],undefined);
    const other = await loadOzonRnpAccruals(db,'melori',one,two,today);
    assert.deepEqual(other.days[one].items,{});
    assert.deepEqual(other.codes,[]);
  } finally {await db.close();}
});

test('Октябрь берётся из сверенного отчёта, выкупы и расходы кабинета не удваивают начисления', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema app_private;
      create table droprise_settings(key text primary key, value jsonb);
      create table app_private.stock_snapshots(project text, marketplace text, account_id text, snapshot_day date,payload jsonb);
      create table app_private.ozon_logistics_days(project text,accrual_day date,updated_at timestamptz,payload jsonb);
      create table app_private.ozon_finance_pilots(project text,account_id text,month date,payload jsonb,loaded_at timestamptz);
      insert into droprise_settings values ('ozCfg','{"clientId":"738786"}');
    `);
    const day = '2026-10-22';
    const pilot = {
      version:1,project:'droprise',accountId:'738786',month:'2026-10',from:'2026-10-01',to:'2026-10-31',
      daily:[{day},{day:'2026-10-23'}],
      products:[{day,code:'05532',unmapped:false,lines:{
        realization:{'Реализация за вычетом возвратов':750000},commission:{'Вознаграждение Ozon':-352500},
        logistics:{'Логистика':-7700,'Доставка до места выдачи':-989},
        advertising:{'Продвижение бренда':-11250,'Звёздные товары':-6750,'Оплата за клик · Performance':-27633},
        acquiring:{'Эквайринг':-7360},buyout:{'Выкуп Ozon':750000},compensation:{'Товарная компенсация · отчёт № 1':5000},
      }}],
      account:[{day,label:'Корректировка стоимости услуг',cents:10000}],
    };
    await db.query("insert into app_private.ozon_finance_pilots values ('droprise','738786','2026-10-01',$1,now())",[JSON.stringify(pilot)]);
    await db.query("insert into app_private.ozon_logistics_days values ('droprise',$1,now(),$2)",
      [day,JSON.stringify({accountId:'738786',source:'/v1/finance/accrual/by-day',accruals:[]})]);
    const result = await loadOzonRnpAccruals(db,'droprise',day,'2026-10-23',today);
    assert.equal(result.days[day].items['05532'].amountCents,340818);
    assert.equal(result.days[day].items['05532'].lines.buyout,undefined);
    assert.deepEqual(result.days['2026-10-23'].items,{});
    assert(validOzonRnpAccrualRange('2026-10-01','2026-10-31'));
    assert(!validOzonRnpAccrualRange('2026-10-01','2026-11-01'));
    assert(!validOzonRnpAccrualRange('2026-02-31','2026-10-01'));
  } finally {await db.close();}
});
