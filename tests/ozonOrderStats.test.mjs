import test from "node:test";
import assert from "node:assert/strict";
import {ozonOrderStats} from "../src/lib/ozonOrderStats.js";

const from="2026-11-30", to="2026-12-01";
const report={from,to,accountId:"42",rows:[],costParts:[],missingDays:[]};
const day=(date,items)=>({day:date,version:1,accountId:"42",complete:false,items});
const orders={[from]:day(from,{A:{units:3},B:{units:2}}),[to]:day(to,{B:{units:4}})};

test("Сводка учитывает штуки без цены, продажи без себестоимости и архив отдельно от возвратов и выкупов Ozon",()=>{
  const costParts=[
    {day:from,archive:true,code:"A",sold:3,returned:5,cents:-200},
    {day:to,code:"A",cents:1000,units:2,included:false},
    {day:to,code:"B",cents:-100,units:1},
    {day:to,code:"A",kind:"buyout",cents:900,units:6},
    {day:to,code:"A",kind:"buyoutReturn",cents:-100,units:1},
    {day:to,code:null,cents:100,units:1},
  ];
  const stats=ozonOrderStats({...report,costParts},orders);
  assert.deepEqual(stats.days,[{day:from,orders:5,sales:3},{day:to,orders:4,sales:3}]);
  assert.deepEqual(stats.top,[{code:"B",units:6},{code:"A",units:3}]);
  assert.equal(ozonOrderStats({...report,costParts},orders,{itemsOnly:true}).sales.units,5);
  const one=ozonOrderStats({...report,costParts},orders,{code:"A"});
  assert.deepEqual(one.days,[{day:from,orders:3,sales:3},{day:to,orders:0,sales:2}]);
});

test("Пропуски, чужие кабинеты и некорректные данные отличаются от нулевых дней",()=>{
  for (const invalid of [undefined,day(to,{}),{...orders[from],accountId:"53"},day(from,{A:{units:null}})]) {
    const stats=ozonOrderStats({...report,missingDays:[to]},{[from]:invalid,[to]:day(to,{})});
    assert.deepEqual(stats.days,[{day:from,orders:null,sales:0},{day:to,orders:0,sales:null}]);
    assert.deepEqual(stats.orders,{count:1,units:0});
  }
  const partial=ozonOrderStats({...report,rows:[{day:from,unconfirmedTax:true}],costParts:[{day:to,cents:25,units:null}]},{});
  assert.equal(partial.orders.units,null);
  assert.equal(partial.sales.units,null);
});

test("Сумма топ-7 и остальных равна заказам за один день",()=>{
  const items=Object.fromEntries(Array.from({length:10},(_,i)=>["0"+i,{units:i+1}]));
  const stats=ozonOrderStats({...report,to:from},{[from]:day(from,items)});
  assert.equal(stats.top.length,7);
  assert.equal(stats.other,6);
  assert.equal(stats.top.reduce((n,x)=>n+x.units,stats.other),stats.orders.units);
  assert.equal(stats.orders.units,55);
});
