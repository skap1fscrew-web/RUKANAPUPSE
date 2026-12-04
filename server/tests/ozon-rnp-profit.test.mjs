import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {addOzonRnpProfit} from '../ozon-rnp-profit.mjs';

const first = '2026-12-01';
const second = '2026-12-02';
const third = '2026-12-03';
const fourth = '2026-12-04';
const sale = (amountCents,units,taxCents) => ({
  amountCents,sales:{units},lines:{realization:{Продажи:amountCents}},
  tax:taxCents == null ? null : {totalCents:taxCents},
});

test('ЧП использует себестоимость на дату или ближайшую предшествующую и сохраняет признак оценки',async () => {
  const db = new PGlite();
  try {
    await db.exec('create table droprise_settings(key text primary key,value jsonb); create table settings(like droprise_settings including all)');
    const save = async (table,day,items,direct=true) => db.query(
      `insert into ${table} values ($1,$2)`,
      ['inventoryCost:'+day,JSON.stringify({version:2,day,direct,uncertain:false,items})]);
    await save('droprise_settings',first,{'05522':{average:1800.0428571428572,uncertain:true}});
    await save('droprise_settings',second,{'05522':{average:0}},false);
    await save('droprise_settings',third,{'05522':{average:null,reason:'Не хватает проведённых приёмок'}});
    await save('droprise_settings',fourth,{
      '05522':{average:1700,uncertain:false},late:{average:400,uncertain:false},
      loss:{average:30,uncertain:false},zero:{average:0,uncertain:false},
    });
    await save('settings',first,{'05522':{average:2000,uncertain:false}});
    const data = {days:{
      [second]:{items:{
        '05522':sale(1774345,6,161645),
        late:sale(100000,1,8000),
        expenses:{amountCents:-100,lines:{advertising:{Реклама:-100}}},
      }},
      [third]:{taxIncomplete:true,items:{
        '05522':sale(1142761,4,112994),
        noTax:sale(200,2,null),
        noQuantity:sale(200,null,16),
      }},
      [fourth]:{items:{'05522':sale(565408,2,55046),loss:sale(2000,1,160),zero:sale(2000,1,160)}},
    }};
    const {days} = await addOzonRnpProfit(db,'droprise',second,fourth,data);
    const secondProfit = days[second].items['05522'].profit;
    assert.equal(secondProfit.totalCents,532674);
    assert.equal(secondProfit.costCents,1080026);
    assert.equal(secondProfit.roi,532674/1080026);
    assert.equal(secondProfit.cost.day,first);
    assert.equal(secondProfit.approximate,true);
    assert.equal(days[second].items.late.profit.unavailable,'Нет себестоимости за эту или более раннюю дату');
    assert.deepEqual(days[second].items.expenses.profit,{
      totalCents:-100,taxCents:0,costCents:0,units:0,cost:null,roi:null,approximate:false,
    });
    assert.equal(days[third].items['05522'].profit.totalCents,309750);
    assert.equal(days[third].items.noTax.profit.unavailable,'Нет подтверждённой суммы налога');
    assert.equal(days[third].items.noQuantity.profit.unavailable,'Нет подтверждённого количества продаж');
    assert.equal(days[fourth].items['05522'].profit.totalCents,170362);
    assert.equal(days[fourth].items['05522'].profit.approximate,false);
    assert.equal(days[fourth].items.loss.profit.roi,-1160/3000);
    assert.equal(days[fourth].items.zero.profit.roi,null);
  } finally {await db.close();}
});
