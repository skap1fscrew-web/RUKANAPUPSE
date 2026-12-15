import test from "node:test";
import assert from "node:assert/strict";
import {summarizeOzonJournal} from "../server/ozon-finance-journal.mjs";
import {filterOzonJournal} from "../src/lib/ozonJournalFilter.js";
import {ozonOrderStats} from "../src/lib/ozonOrderStats.js";
import {marketSummary} from "../src/lib/marketSummary.js";
import {chartDays,chartScale,orderTile} from "../src/lib/summaryChart.js";

const from="2026-12-01",second="2026-12-02",to="2026-12-03";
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
    assert.equal(a.profit+b.profit,report.metrics.all.profitCents);
    assert.equal(a.realization+b.realization,report.metrics.all.realizationCents);
    assert.equal(a.adSpend,codes.length?400*codes.length:1300);
    assert.equal(a.adRatio,a.adSpend/a.realization*100);
    assert.equal(c.profit,undefined);
    assert.equal(c.adRatio,undefined);
    if(codes.length===1){assert.equal(b.profit,0);assert.equal(b.adRatio,null);}
  }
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
