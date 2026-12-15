import test from "node:test";
import assert from "node:assert/strict";
import {summarizeOzonJournal} from "../server/ozon-finance-journal.mjs";
import {filterOzonJournal} from "../src/lib/ozonJournalFilter.js";
import {ozonOrderStats} from "../src/lib/ozonOrderStats.js";
import {advertisingMetrics} from "../src/lib/ozonJournalAds.js";

const day="2026-12-01",accountId="42";
const rates=new Map([["2026-12",{regime:"ausn-income",rate:8,vatRate:0}]]);
const a={code:"001",units:1,cents:10000,costCents:3000,expense:1100};
const b={code:"002",units:4,cents:80000,costCents:50000,expense:4000};
const c={code:"003",units:2,cents:40000,costCents:9000,expense:300};
function journal(items) {
  const sales=items.map(item=>({...item,day,taxBase:item.cents,beforeSppCents:item.cents}));
  const rows=items.flatMap(({code,cents,expense})=>[
    {day,code,scope:"item",kind:"sale",title:"Реализация",cents},
    {day,code,scope:"item",kind:"logistics",title:"Логистика",typeId:59,cents:-expense},
    {day,code,scope:"item",kind:"advertising",title:"Реклама",cents:-100},
  ]);
  return {...summarizeOzonJournal([{day,rows,sales}],day,day,day,"2026-12-02",rates,new Map()),accountId};
}
const report=journal([a,b,c]);
const codes=new Set([a.code,b.code]);

test("На дате без отчёта выкупов фильтр по товару без операций не рисует нулевую прибыль",()=>{
  const gap="2026-12-02";
  const raw={...report,dailyMetrics:{[gap]:{}},coverage:{buyoutMissingDays:[gap]}};
  const metric=filterOzonJournal(raw,codes).dailyMetrics[gap];
  assert.equal(metric.profitCents,null);
  assert.equal(metric.marketplaceBuyoutUnits,null);
});

test("Один артикул без себестоимости блокирует суммарную прибыль и проценты, но сохраняет выкупы",()=>{
  const raw=journal([a,{...b,costCents:null,kind:"buyout"},c]);
  const selected=filterOzonJournal(raw,codes);
  for(const metric of [selected.metrics.all,selected.dailyMetrics[day]]){
    assert.equal(metric.profitCents,null);
    assert.equal(metric.roi,null);
    assert.equal(metric.margin,null);
    assert.equal(metric.marketplaceBuyoutUnits,b.units);
    assert.equal(metric.marketplaceBuyoutCents,b.cents);
  }
  assert.ok(filterOzonJournal(raw,new Set([a.code])).metrics.all.profitCents>0);
});

test("Результат по двум товарам совпадает с отдельным серверным расчётом за период",()=>{
  const selected=filterOzonJournal({...report,rows:[...report.rows,
    {scope:"account",kind:"advertising",day,cents:-5000},
    {scope:"pending",kind:"advertising",day,cents:-2000}]},codes);
  const expected=journal([a,b]).metrics.all;
  const metric=selected.metrics.all;
  assert.ok(expected.profitCents>0);
  for(const key of ["roi","margin","taxCents","costCents","accrualsCents","profitCents","realizationUnits",
    "realizationCents","penaltyCents","averageLogisticsCents"])assert.equal(metric[key],expected[key],key);
  assert.equal(metric.averageLogisticsCents,1020);
  assert.equal(selected.rows.length,6);
  assert.deepEqual(selected.costParts.map(r=>r.code).sort(),[a.code,b.code]);
  assert.equal(selected.taxParts.reduce((n,r)=>n-r.cents,0),metric.taxCents);
  assert.deepEqual(advertisingMetrics(selected,metric.realizationCents),{expenseCents:200,ratio:200/90000*100});
});

test("Заказы, выкупы и рейтинг используют один набор артикулов",()=>{
  const items=Object.fromEntries([a,b,c].map(row=>[row.code,{units:row.units,sellerSumCents:row.cents}]));
  const stats=ozonOrderStats(report,{[day]:{day,accountId,version:1,items}},{codes});
  assert.equal(stats.orders.units,5);
  assert.equal(stats.sales.units,5);
  assert.equal(stats.orders.cents,90000);
  assert.equal(stats.sales.cents,90000);
  assert.deepEqual(stats.top.map(row=>row.code),[b.code,a.code]);
});

test("Сброс возвращает общую сводку, артикул без начислений не получает показатели кабинета",()=>{
  assert.equal(filterOzonJournal(report,new Set()),report);
  const one=filterOzonJournal(report,new Set([a.code]));
  assert.equal(one.metrics.all,report.products.find(p=>p.code===a.code).metrics);
  const absent=filterOzonJournal(report,new Set(["004"]));
  assert.equal(absent.metrics.all.profitCents,null);
  assert.equal(absent.rows.length+absent.costParts.length+absent.taxParts.length,0);
});

test("Пропуски цены, количества и налога не превращаются в нулевые значения",()=>{
  const products=report.products.map(p=>p.code!==a.code?p:{...p,metrics:{...p.metrics,
    partial:true,missingBeforeSpp:true,beforeSppCents:null,logisticsNetUnits:null,realizationUnits:null}});
  const m=filterOzonJournal({...report,products},codes).metrics.all;
  assert.equal(m.margin,null);
  assert.equal(m.averageLogisticsCents,null);
  assert.equal(m.realizationUnits,null);
  assert.equal(m.partial,true);
  const noTax=journal([{...a,taxBase:null},b]);
  const excluded=noTax.products.map(p=>({...p,metrics:{...p.metrics,profitCents:null,missingTax:1}}));
  const unknown=filterOzonJournal({...noTax,products:excluded},codes).metrics.all;
  assert.equal(unknown.profitCents,null);
  assert.equal(unknown.missingTax,2);
});
