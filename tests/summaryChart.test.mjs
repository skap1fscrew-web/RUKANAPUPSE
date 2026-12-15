import test from "node:test";
import assert from "node:assert/strict";
import {summarizeOzonJournal} from "../server/ozon-finance-journal.mjs";
import {filterOzonJournal} from "../src/lib/ozonJournalFilter.js";
import {advertisingMetrics} from "../src/lib/ozonJournalAds.js";
import {ozonOrderStats} from "../src/lib/ozonOrderStats.js";
import {marketSummary} from "../src/lib/marketSummary.js";
import {chartDays,chartScale,orderTile,orderBasis} from "../src/lib/summaryChart.js";

const from="2026-12-01",second="2026-12-02",to="2026-12-03";
test("Ozon · одинаковая база плитки, графика и топа с отменами, РНП без отмен",()=>{
  const day="2026-12-13";
  const report={from:day,to:day,accountId:"1",rows:[],costParts:[],missingDays:[]};
  const snapshot={day,version:1,accountId:"1",items:{A:{units:156,sellerSumCents:69615500}},
    summaryOrders:{A:{units:166,cancelledUnits:10,sellerSumCents:72000600},B:{units:6,cancelledUnits:6,sellerSumCents:3200000}}};
  const days={[day]:snapshot};
  const stats=ozonOrderStats(report,days);
  const tile=orderTile(stats,{days},"ozon");
  assert.equal(tile.quantity,"172");
  assert.equal(tile.value.replace(/\s/g,""),"752006₽");
  assert.equal(tile.tip,"Из них отменено 16 шт. · Без отмен 156 шт.");
  assert.match(orderBasis(stats,"ozon"),/принятия в обработку/);
  assert.equal(chartDays(report,stats,"ozon")[0].orders,172);
  assert.equal(stats.byAmount.top.reduce((sum,row)=>sum+row.cents,0),75200600);
  const one=ozonOrderStats(report,days,{codes:new Set(["B"])});
  assert.equal(one.orders.units,6);
  assert.equal(one.orders.cancelledUnits,6);
  assert.equal(one.orders.cents,3200000);
  const net=ozonOrderStats(report,days,{includeCancelled:false});
  assert.equal(net.orders.units,156);
  assert.equal(net.orders.cents,69615500);
  const mixed=ozonOrderStats({...report,from},{...days,[from]:{...snapshot,day:from,summaryOrders:undefined}});
  assert.equal(mixed.orders.count,1);
  assert.equal(mixed.days[0].orders,null);
  assert.equal(mixed.orders.units,172);
  snapshot.summaryOrders.B.sellerSumCents=null;
  const incomplete=ozonOrderStats(report,days,{ozData:{dailyProducts:{[day]:{B:{orders:6,orderSum:32000}}}}});
  assert.equal(incomplete.orders.cents,null);
  assert.equal(incomplete.orders.units,172);
});
function date(day,codes) {
  const sales=codes.map((code,i)=>({day,code,units:1,cents:10000*(i+1),costCents:3000,
    beforeSppCents:11000*(i+1),taxBase:10000*(i+1)}));
  const rows=sales.flatMap(({code,cents})=>[
    {day,code,cents,kind:"sale",scope:"item"},
    {day,code,cents:-400,kind:"advertising",scope:"item"},
  ]);
  rows.push({day,scope:"account",kind:"advertising",cents:-100});
  return {day,rows,sales};
}

test("Ozon · прибыль по датам совпадает с итогом, фильтр исключает рекламу кабинета, пропуск остаётся пропуском",()=>{
  const raw=summarizeOzonJournal([date(from,["A","B","C"]),date(second,["B"])],from,to,to,to,
    new Map([["2026-12",{regime:"ausn-income",rate:8,vatRate:0}]]),new Map());
  const stats=ozonOrderStats(raw,{});
  for(const codes of [[],["A","B"],["A"]]){
    const report=filterOzonJournal(raw,new Set(codes));
    const [a,b,c]=chartDays(report,stats,"ozon");
    assert.ok(a.profit>0);
    assert.equal(report.metrics.all.profitCents,null);
    const full=summarizeOzonJournal([date(from,["A","B","C"]),date(second,["B"])],from,second,to,to,
      new Map([["2026-12",{regime:"ausn-income",rate:8,vatRate:0}]]),new Map());
    assert.equal(a.profit+b.profit,filterOzonJournal(full,new Set(codes)).metrics.all.profitCents);
    assert.equal(a.realization+b.realization,report.metrics.all.realizationCents);
    assert.equal(a.adSpend,codes.length?400*codes.length:1300);
    const base=codes.length===1?11000:codes.length===2?33000:66000;
    assert.equal(a.adRatio,a.adSpend/base*100);
    assert.equal(advertisingMetrics(report).ratio,null);
    assert.equal(advertisingMetrics(filterOzonJournal(full,new Set(codes))).ratio,
      (a.adSpend+b.adSpend)/(base+(codes.length===1?0:11000))*100);
    assert.equal(c.profit,undefined);
    assert.equal(c.adRatio,undefined);
    if(codes.length===1){assert.equal(b.profit,0);assert.equal(b.adRatio,null);}
  }
});

test("ДРР Ozon · выкупы, возвраты и продажи без себестоимости или налога учитываются по цене до СПП",()=>{
  const source=date(from,["A","B"]);
  source.sales[0].costCents=null;
  source.sales[1].taxBase=null;
  for(const [kind,cents,beforeSppCents] of [["refund",-1000,-2000],["buyout",5000,10000],["buyoutReturn",-500,-1000]]){
    source.sales.push({day:from,code:"A",kind,units:1,cents,beforeSppCents,costCents:500,taxBase:cents});
    source.rows.push({day:from,code:"A",scope:"item",kind,cents});
  }
  const check=(expected,missing=[])=>{
    const report=summarizeOzonJournal([source],from,from,to,to,new Map(),new Map(),missing);
    const stats={days:[{day:from}]};
    assert.equal(report.metrics.all.realizationBeforeSppCents,expected);
    assert.equal(advertisingMetrics(report).expenseCents,900);
    assert.equal(advertisingMetrics(report).ratio,expected?900/expected*100:null);
    assert.equal(chartDays(report,stats,"ozon")[0].adRatio,advertisingMetrics(report).ratio);
    return report;
  };
  check(40000);
  check(null,[from]);
  source.sales[1].beforeSppCents=null;
  const report=check(null);
  const onlyA=filterOzonJournal(report,new Set(["A"]));
  assert.equal(advertisingMetrics(onlyA).ratio,400/18000*100);
});

test("WB · недостающая цена не занижает сумму, количество и прибыль доступны отдельно",()=>{
  const raw={market:"wb",days:{[from]:{orders:{A:{units:2,cents:10000}},items:{}},
    [second]:{orders:{A:{units:1,cents:null}},items:{},adsMissing:true}}};
  const report=marketSummary(raw);
  const tile=orderTile(report.stats,{},"wb");
  assert.equal(tile.value,"—");
  assert.equal(tile.quantity,"3");
  assert.equal(tile.reason,"Неполная сумма");
  const [a,b]=chartDays(report,report.stats,"wb");
  assert.equal(a.profit,0);
  assert.equal(b.profit,null);
  assert.equal(b.ordersCents,null);
  assert.equal(a.ordersCents,10000);
});

test("ЯМ · исключения действуют на весь период, затраты без продаж остаются в своём дне, ДРР неизвестен",()=>{
  const sale={amountCents:10000,soldCents:10000,costUnits:1,profit:{totalCents:7000,costCents:3000}};
  const raw={market:"ym",days:{
    [from]:{items:{},realization:{A:sale,B:sale},services:{},logistics:{}},
    [second]:{items:{},realization:{B:{...sale,profit:{unavailable:"нет данных"}}},services:{A:{"boost.json":200}},logistics:{}},
    [to]:{items:{},realization:{A:sale}},
  }};
  const report=marketSummary(raw);
  const days=chartDays(report,report.stats,"ym");
  assert.deepEqual(days.map(d=>d.profit),[7000,-200,null]);
  assert.equal(report.metrics.all.profitCents,6800);
  assert.ok(days.every(d=>d.adRatio===null));
});

test("Шкала учитывает убытки и ноль, не ломается на одном дне или пустой серии",()=>{
  for(const list of [[-2500,1000,null],[-500],[0],[null],[600]]){
    const {y,ticks}=chartScale(list.map(profit=>({profit})),[{field:"profit"}],10,200);
    assert.ok(ticks.includes(0));
    for(const n of list.filter(Number.isFinite))assert.ok(y(n)>=10&&y(n)<=200);
  }
});
