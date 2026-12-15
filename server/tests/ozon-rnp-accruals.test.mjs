import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadOzonRnpAccruals,validOzonRnpAccrualRange} from '../ozon-rnp-accruals.mjs';
import {loadTaxSettings,saveTaxSettings,loadOzonTaxSettings} from '../tax-settings.mjs';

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
      posting:{products:[{sku:22,quantity:2,commission:{sale_amount:rub(600),sale_commission:rub(-200),
        sale_price:rub(390),coinvestment:rub(10),bonus:rub(200)},
        delivery:{services:[{type_id:32,accrued:rub(-15)}]}}]},
    });
    const realization = (id, day, sku, quantity, amount, total = amount) => finance(id,day,total,{
      unit_number:sku === 22 ? '111-222-1' : `333-444-${sku}`,
      posting:{products:[{sku,quantity,commission:{sale_amount:rub(amount),sale_commission:rub(0),
        sale_price:rub(amount * 0.6),coinvestment:rub(amount * 0.05),bonus:rub(amount * 0.35)}}]},
    });
    const fee = (id,day,type,total) => finance(id,day,total,{non_item_fee:{type_id:type}});
    const recent = async (project,account,day,accruals) => db.query(
      'insert into app_private.ozon_logistics_days values ($1,$2,now(),$3)',
      [project,day,JSON.stringify({accountId:account,source:'/v1/finance/accrual/by-day',accruals})]);
    await recent('droprise','738786',one,[
      sale,fee(2,one,41,-12),fee(3,one,12,-30),fee(4,one,92,-5),
      realization(7,one,11,1,900),realization(8,one,22,1,-900),
      realization(9,one,33,1,-400),
    ]);
    await recent('droprise','738786',two,[fee(5,two,41,-9),fee(6,two,25,200)]);
    await recent('droprise','previous',three,[]);
    await recent('droprise','738786',today,[
      realization(10,today,33,2,500),realization(11,today,33,undefined,400),
      realization(12,today,22,1,200,100),
    ]);
    await recent('melori','melori-test',one,[]);
    await db.query('insert into droprise_settings values ($1,$2)',[`ozAdDay:${one}`,JSON.stringify({complete:true,scope:'SKU',bySku:{22:12.34}})]);
    await db.query("insert into droprise_settings values ('ozAd',$1)",[JSON.stringify({
      dayMeta:{[today]:{complete:true,scope:'SKU'}},bySku:{[today]:{22:4.29}},
    })]);
    await db.query("insert into droprise_settings values ('ozRnpTax:738786:2026-11',$1)",
      [JSON.stringify({regime:'usn-income',rate:6,vatRate:5})]);
    await db.query("insert into settings values ('ozRnpTax:738786:2026-11',$1)",
      [JSON.stringify({regime:'usn-income',rate:6,vatRate:5})]);
    const result = await loadOzonRnpAccruals(db,'droprise',one,'2026-12-04',today);
    assert.deepEqual(result.codes.sort(),['05523','05532']);
    const first = result.days[one].items['05532'];
    assert.equal(first.amountCents,36766);
    assert.equal(first.lines.logistics.Логистика,-1500);
    assert.equal(first.lines.other['Жалобы покупателей'],-500);
    assert.equal(first.lines.advertising['Оплата за клик · Performance'],-1234);
    assert.deepEqual(first.sales,{cents:150000,units:3});
    assert.equal(first.tax.salesCents,40000);
    assert.equal(first.tax.realizationCents,60000);
    assert.equal(first.tax.totalCents,4191);
    assert.equal(result.days[one].items['05523'].tax.totalCents,-2724);
    assert.equal(result.days[one].items['05523'].tax.share,null);
    assert.equal(result.days[one].items['05523'].sales,undefined);
    assert.equal(result.days[two].incomplete,true);
    assert.equal(result.days[two].taxSettings,null);
    assert.equal(result.days[two].taxIncomplete,true);
    assert.equal(result.days[two].notices.length,2);
    assert.deepEqual(result.days[two].items,{});
    assert.equal(result.days[three],undefined);
    assert.equal(result.days[today].items['05532'].amountCents,-429);
    assert.deepEqual(result.days[today].items['05532'].sales,{cents:null,units:null});
    assert.deepEqual(result.days[today].items['05523'].sales,{cents:90000,units:null});
    assert.equal(result.days[today].preliminary,true);
    assert.equal(result.days['2026-12-04'],undefined);
    const other = await loadOzonRnpAccruals(db,'melori',one,two,today);
    assert.deepEqual(other.days[one].items,{});
    assert.equal(other.days[one].taxSettings,null);
    assert.deepEqual(other.codes,[]);

    await db.query("insert into settings values ('taxRate:moskvin:2026-12',$1)",
      [JSON.stringify({regime:'usn-income',rate:6,vatRate:0})]);
    const newFormat = (id, sign, sku, expected) => finance(id,'2026-12-04',expected,{
      posting:{products:[{sku,quantity:1,commission:{
        sale_amount:rub(1000*sign),sale_commission:null,commission:rub(-30*sign),
        sale_price:rub(990*sign),coinvestment:rub(10*sign),bonus:rub(50*sign),
      },delivery:{services:[{type_id:32,accrued:rub(-20)}]}}]},
    });
    await recent('droprise','738786','2026-12-04',[
      newFormat(13,1,22,1000),newFormat(14,-1,33,-1040),
      newFormat(15,1,11,1010), // Итог расходится с Ozon.
    ]);
    const updated = (await loadOzonRnpAccruals(db,'droprise','2026-12-04','2026-12-04','2026-12-04')).days['2026-12-04'];
    const saleWithMismatch = updated.items['05532'];
    assert.equal(updated.incomplete,true);
    assert.equal(saleWithMismatch.amountCents,100000);
    assert.equal(saleWithMismatch.lines.realization['Баллы за скидки'],5000);
    assert.equal(saleWithMismatch.lines.commission['Вознаграждение Ozon'],-3000);
    assert.deepEqual(saleWithMismatch.sales,{cents:null,units:null});
    assert.equal(saleWithMismatch.tax,null);
    const refund = updated.items['05523'];
    assert.equal(refund.amountCents,-104000);
    assert.equal(refund.sales,undefined);
    assert.equal(refund.tax.salesCents,-100000);
    assert.equal(refund.tax.totalCents,-6000);

    await db.query("delete from app_private.ozon_logistics_days where project='droprise' and accrual_day='2026-12-04'");
    await recent('droprise','738786','2026-12-04',[newFormat(13,1,22,1000)]);
    const verified = (await loadOzonRnpAccruals(db,'droprise','2026-12-04','2026-12-04','2026-12-04')).days['2026-12-04'];
    assert.equal(verified.incomplete,false);
    assert.deepEqual(verified.items['05532'].sales,{cents:100000,units:1});
    assert.equal(verified.items['05532'].tax.salesCents,100000);
    assert.equal(verified.items['05532'].tax.realizationCents,105000);
    assert.equal(verified.items['05532'].tax.totalCents,6000);
    await db.exec('create table app_private.ozon_buyout_days(project text,account_id text,operation_day date,entries jsonb,fetched_at timestamptz)');
    const entry={posting:'own',sku:'22',offer:'05532_S',units:1,cents:40000};
    await db.query("insert into app_private.ozon_buyout_days values ('droprise','738786','2026-12-04',$1,now())",
      [JSON.stringify([entry])]);
    const combined=(await loadOzonRnpAccruals(db,'droprise','2026-12-04','2026-12-04','2026-12-04')).days['2026-12-04'].items['05532'];
    assert.equal(combined.amountCents,140000);
    assert.equal(combined.buyoutUnits,1);
    assert.deepEqual(combined.sales,verified.items['05532'].sales);
    assert.equal(combined.tax.totalCents,8400);
  } finally {await db.close();}
});

test('Октябрь берётся из сверенного отчёта, выкупы и расходы кабинета не удваивают начисления', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema app_private;
      create table droprise_settings(key text primary key, value jsonb);
      create table settings(key text primary key, value jsonb, updated_at timestamptz not null default now());
      create table app_private.stock_snapshots(project text, marketplace text, account_id text, snapshot_day date,payload jsonb);
      create table app_private.ozon_logistics_days(project text,accrual_day date,updated_at timestamptz,payload jsonb);
      create table app_private.ozon_finance_pilots(project text,account_id text,month date,payload jsonb,loaded_at timestamptz);
      insert into droprise_settings values ('ozCfg','{"clientId":"738786"}');
    `);
    const day = '2026-10-22';
    const pilot = {
      version:1,project:'droprise',accountId:'738786',month:'2026-10',from:'2026-10-01',to:'2026-10-31',
      daily:[{day},{day:'2026-10-23'}],
      products:[{day,code:'05532',unmapped:false,sold:1,returned:0,salesWithCoinvestmentCents:391237,lines:{
        realization:{'Реализация за вычетом возвратов':750000},commission:{'Вознаграждение Ozon':-352500},
        logistics:{'Логистика':-7700,'Доставка до места выдачи':-989},
        advertising:{'Продвижение бренда':-11250,'Звёздные товары':-6750,'Оплата за клик · Performance':-27633},
        acquiring:{'Эквайринг':-7360},buyout:{'Выкуп Ozon':750000},compensation:{'Товарная компенсация · отчёт № 1':5000},
      }},
      {day,code:'05523',sold:2,returned:1,salesCents:1500000,lines:{realization:{'Реализация за вычетом возвратов':750000}}},
      {day,code:'05524',sold:2,returned:1,lines:{realization:{'Реализация за вычетом возвратов':750000}}},
      ],
      account:[{day,label:'Корректировка стоимости услуг',cents:10000}],
    };
    await db.query("insert into app_private.ozon_finance_pilots values ('droprise','738786','2026-10-01',$1,now())",[JSON.stringify(pilot)]);
    await db.query("insert into droprise_settings values ('ozRnpTax:738786:2026-10',$1)",
      [JSON.stringify({regime:'usn-income',rate:6,vatRate:5})]);
    await db.query("insert into app_private.ozon_logistics_days values ('droprise',$1,now(),$2)",
      [day,JSON.stringify({accountId:'738786',source:'/v1/finance/accrual/by-day',accruals:[]})]);
    const result = await loadOzonRnpAccruals(db,'droprise',day,'2026-10-23',today);
    assert.equal(result.days[day].items['05532'].amountCents,340818);
    assert.equal(result.days[day].items['05532'].lines.buyout,undefined);
    assert.deepEqual(result.days[day].items['05532'].sales,{cents:750000,units:1});
    assert.equal(result.days[day].items['05532'].tax.salesCents,391237);
    assert.equal(result.days[day].items['05532'].tax.compensationCents,5000);
    assert.equal(result.days[day].items['05523'].tax,null);
    assert.deepEqual(result.days[day].items['05523'].sales,{cents:1500000,units:2});
    assert.deepEqual(result.days[day].items['05524'].sales,{cents:null,units:2});
    assert.deepEqual(result.days['2026-10-23'].items,{});

    const usn = {regime:'usn-income',rate:6,vatRate:0};
    const osno = {regime:'osno',rate:25,vatRate:20};
    const month = '2026-10';
    assert.deepEqual(await loadTaxSettings(db,month),{
      moskvin:{...usn,vatRate:5},kapitin:null,chatova:null,
    });
    await saveTaxSettings(db,{month,rates:{moskvin:usn,chatova:osno}});
    await saveTaxSettings(db,{month,rates:{kapitin:{...usn,rate:0}}});
    assert.deepEqual(await loadTaxSettings(db,month),{moskvin:usn,kapitin:{...usn,rate:0},chatova:osno});
    assert.deepEqual(await loadTaxSettings(db,'2026-11'),{moskvin:null,kapitin:null,chatova:null});
    const shared = await loadOzonRnpAccruals(db,'droprise',day,'2026-10-23',today);
    assert.deepEqual(shared.days[day].taxSettings,usn);
    assert.equal(shared.days[day].items['05532'].tax.totalCents,23774);
    assert.deepEqual((await loadOzonTaxSettings(db,'melori','2175209',month,month)).get(month),osno);
    assert.equal((await loadOzonTaxSettings(db,'droprise','2175209',month,month)).has(month),false);
    await assert.rejects(saveTaxSettings(db,{month,rates:{moskvin:null,chatova:{...osno,vatRate:101}}}),{status:400});
    assert.deepEqual((await loadTaxSettings(db,month)).moskvin,usn);
    await saveTaxSettings(db,{month,rates:{moskvin:null}});
    assert.equal((await loadTaxSettings(db,month)).moskvin,null);
    const cleared = await loadOzonRnpAccruals(db,'droprise',day,day,today);
    assert.equal(cleared.days[day].taxSettings,null);
    assert.equal(cleared.days[day].items['05532'].tax,undefined);

    assert(validOzonRnpAccrualRange('2026-10-01','2026-10-31'));
    assert(!validOzonRnpAccrualRange('2026-10-01','2026-11-01'));
    assert(!validOzonRnpAccrualRange('2026-02-31','2026-10-01'));
  } finally {await db.close();}
});
