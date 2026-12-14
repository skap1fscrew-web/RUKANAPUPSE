import test from "node:test";
import assert from "node:assert/strict";
import {ozonOrderStats} from "../src/lib/ozonOrderStats.js";

const from="2026-11-30", to="2026-12-01";
const report={from,to,accountId:"42",rows:[],costParts:[],missingDays:[]};
const day=(date,items)=>({day:date,version:1,accountId:"42",complete:false,items});
const orders={[from]:day(from,{A:{units:3},B:{units:2}}),[to]:day(to,{B:{units:4}})};

test("Причины пропусков сгруппированы по артикулу и дню с учётом фильтра и кабинета",()=>{
  const ozData={accountId:"42",dailyProducts:{[from]:{A:{orders:1,orderSum:200},B:{orders:2,orderSum:410}}}};
  const data=ozonOrderStats(report,orders,{ozData});
  assert.deepEqual(data.byAmount.gaps,[{code:"A",days:[{day:from,units:3,rnpUnits:1}]},{code:"B",days:[{day:to,units:4}]}]);
  const one=ozonOrderStats(report,orders,{ozData:{...ozData,accountId:"88"},code:"B"});
  assert.deepEqual(one.byAmount.gaps,[{code:"B",days:[{day:from,units:2},{day:to,units:4}]}]);
  assert.equal(one.byAmount.unpriced,1);
  const restored=ozonOrderStats(report,{[from]:day(from,{A:{units:3,sellerSumCents:0}})},{ozData});
  assert.deepEqual(restored.byAmount.gaps,[]);
});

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
  assert.deepEqual(stats.days,[{day:from,orders:5,sales:3,ordersCents:null,salesCents:null},{day:to,orders:4,sales:3,ordersCents:null,salesCents:null}]);
  assert.deepEqual(stats.top,[{code:"B",units:6},{code:"A",units:3}]);
  assert.equal(ozonOrderStats({...report,costParts},orders,{itemsOnly:true}).sales.units,5);
  const one=ozonOrderStats({...report,costParts},orders,{code:"A"});
  assert.deepEqual(one.days,[{day:from,orders:3,sales:3,ordersCents:null,salesCents:null},{day:to,orders:0,sales:2,ordersCents:0,salesCents:null}]);
});

test("Пропуски, чужие кабинеты и некорректные данные отличаются от нулевых дней",()=>{
  for (const invalid of [undefined,day(to,{}),{...orders[from],accountId:"53"},day(from,{A:{units:null}})]) {
    const stats=ozonOrderStats({...report,missingDays:[to]},{[from]:invalid,[to]:day(to,{})});
    assert.deepEqual(stats.days,[{day:from,orders:null,sales:0,ordersCents:null,salesCents:0},{day:to,orders:0,sales:null,ordersCents:0,salesCents:null}]);
    assert.deepEqual(stats.orders,{count:1,units:0,pricedDays:1,cents:0});
  }
  const partial=ozonOrderStats({...report,rows:[{day:from,unconfirmedTax:true}],costParts:[{day:to,cents:25,units:null}]},{});
  assert.equal(partial.orders.units,null);
  assert.equal(partial.sales.units,null);
});

test("Сумма топ-10 и остальных равна заказам за один день",()=>{
  const items=Object.fromEntries(Array.from({length:13},(_,i)=>["0"+i,{units:i+1}]));
  const stats=ozonOrderStats({...report,to:from},{[from]:day(from,items)});
  assert.equal(stats.top.length,10);
  assert.deepEqual(stats.remaining,[{code:"02",units:3},{code:"01",units:2},{code:"00",units:1}]);
  assert.equal(stats.other,6);
  assert.equal(stats.top.reduce((n,x)=>n+x.units,stats.other),stats.orders.units);
  assert.equal(stats.orders.units,91);
});

test("После выбора товаров граница топ-10 и остаток пересчитываются по артикулу за весь период",()=>{
  const items=Object.fromEntries(Array.from({length:14},(_,i)=>[String(i).padStart(3,"0"),{units:1}]));
  const snapshots={[from]:day(from,items),[to]:day(to,{"013":{units:4},"010":{units:3}})};
  const codes=new Set(Object.keys(items).slice(3));
  const stats=ozonOrderStats(report,snapshots,{codes});
  assert.deepEqual(stats.top.slice(0,2),[{code:"013",units:5},{code:"010",units:4}]);
  assert.deepEqual(stats.remaining,[{code:"012",units:1}]);
  assert.equal(stats.orders.units,18);
  codes.delete("013");
  const ten=ozonOrderStats(report,snapshots,{codes});
  assert.equal(ten.top.length,10);
  assert.deepEqual(ten.remaining,[]);
  assert.equal(ten.other,0);
});

test("Суммы до СПП по дням и артикулу берутся за все единицы ровно один раз",()=>{
  const costParts=[
    {day:from,code:"A",units:3,cents:900,beforeSppCents:1500},
    {day:from,code:"B",units:1,cents:400,beforeSppCents:650},
    {day:from,code:"B",units:1,cents:-400,beforeSppCents:-650},
    {day:from,code:"A",kind:"buyout",units:1,cents:300,beforeSppCents:500},
    {day:to,code:"A",archive:true,sold:2,returned:0,beforeSppCents:1000},
    {day:to,code:"A",archive:true,sold:0,returned:1,beforeSppCents:-500}
  ];
  const snapshots={...orders,[from]:day(from,{A:{units:3,sumCents:900,sellerSumCents:1500},B:{units:2,sumCents:800}})};
  const ozData={dailyProducts:{[from]:{A:{orders:3,orderSum:99},B:{orders:2,orderSum:13.12}},[to]:{B:{orders:4,orderSum:26}}}};
  const all=ozonOrderStats({...report,costParts},snapshots,{ozData});
  assert.deepEqual(all.orders,{units:9,cents:5412,count:2,pricedDays:2});
  assert.deepEqual(all.byAmount.top,[{code:"B",cents:3912},{code:"A",cents:1500}]);
  assert.deepEqual(all.sales,{units:6,cents:3150,count:2,pricedDays:2});
  const one=ozonOrderStats({...report,costParts},snapshots,{ozData,code:"A"});
  assert.equal(one.orders.cents,1500);
  assert.equal(one.sales.cents,2500);
});

test("Не подменяем цену продавца ценой покупателя, чужим кабинетом или неполной суммой",()=>{
  const costParts=[{day:from,code:"A",archive:true,sold:3,returned:1,beforeSppCents:500}];
  const dailyProducts={[from]:{A:{orders:3,orderSum:15},B:{orders:1,orderSum:10}},[to]:{B:{orders:4,orderSum:16}}};
  const stats=ozonOrderStats({...report,costParts},orders,{ozData:{dailyProducts}});
  assert.equal(stats.days[0].ordersCents,null);
  assert.equal(stats.days[0].salesCents,null);
  assert.equal(stats.orders.pricedDays,1);
  assert.equal(ozonOrderStats(report,orders,{ozData:{accountId:"99",dailyProducts}}).orders.cents,null);
  const bad={[from]:day(from,{A:{units:3,sumCents:555,sellerSumCents:null}})};
  assert.equal(ozonOrderStats(report,bad,{ozData:{dailyProducts}}).orders.cents,null);
});

test("Рейтинг по сумме выбирает свою десятку из всех артикулов и пересчитывает остаток",()=>{
  const items=Object.fromEntries(Array.from({length:12},(_,i)=>[String(i).padStart(2,"0"),
    {units:i+1,sellerSumCents:i===0?99999:10000}]));
  const snapshots={[from]:day(from,items),[to]:day(to,{"01":{units:1,sellerSumCents:735}})};
  const {top,remaining,byAmount,orders}=ozonOrderStats(report,snapshots);
  assert.equal(top[0].code,"11");
  assert.equal(remaining.at(-1).code,"00");
  assert.deepEqual(byAmount.top.slice(0,2),[{code:"00",cents:99999},{code:"01",cents:10735}]);
  assert.deepEqual(byAmount.remaining,[{code:"10",cents:10000},{code:"11",cents:10000}]);
  assert.equal(byAmount.other,20000);
  assert.equal(byAmount.top.reduce((sum,item)=>sum+item.cents,byAmount.other),orders.cents);
  items["01"].sellerSumCents=null;
  const partial=ozonOrderStats(report,snapshots).byAmount;
  assert.equal(partial.unpriced,1);
  assert.deepEqual(partial.remaining.at(-1),{code:"01",cents:null});
  assert.equal(partial.other,null);
});
