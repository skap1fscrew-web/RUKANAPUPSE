import test from "node:test";
import assert from "node:assert/strict";
import {accountGroups,journalTiles,operationLabel} from "../src/lib/journalTiles.js";
import {marketSummary} from "../src/lib/marketSummary.js";

test("Ozon — архивные операции считаются по количеству, суммы учитываются однократно со знаком",()=>{
  const rows=[
    {scope:"item",cents:89000},{scope:"account",cents:-12000,count:6},
    {scope:"account",cents:2500},{scope:"pending",cents:-1200},{scope:"pending",cents:1200},
  ];
  const {account,pending}=journalTiles("ozon",{missingDays:[]},rows);
  assert.deepEqual(account,{count:7,cents:-9500,partial:false,rows:rows.slice(1,3)});
  assert.deepEqual(pending,{count:2,cents:0,partial:false,rows:rows.slice(3)});
  assert.deepEqual([1,2,11,21].map(operationLabel),["1 операция","2 операции","11 операций","21 операция"]);
});

test("Кабинет Ozon группирует услуги за весь период и сохраняет строки, знаки и архивные количества",()=>{
  const title="Дополнительная упаковка на складе Ozon";
  const rows=[
    {scope:"account",title,day:"2026-12-15",typeId:92,cents:-1500,ref:"1",posting:"123-1"},
    {scope:"pending",title,cents:-800},{scope:"item",title,cents:-900},
    {scope:"account",title:"Хранение",cents:-400},
    {scope:"account",title,day:"2026-12-14",typeId:92,cents:1500,ref:"2"},
    {scope:"account",title:"  Дополнительная  упаковка на складе Ozon ",day:"2026-11-30",count:5,cents:-7500},
  ];
  const original=structuredClone(rows);
  const {account}=journalTiles("ozon",{},rows);
  const groups=accountGroups(account.rows);
  assert.deepEqual(groups.map(g=>[g.title,g.count,g.cents]),[[title,7,-7500],["Хранение",1,-400]]);
  assert.deepEqual(groups[0].rows,[rows[0],rows[4],rows[5]]);
  for(const key of ["count","cents"])assert.equal(groups.reduce((sum,g)=>sum+g[key],0),account[key]);
  assert.deepEqual(rows,original);
});

test("Кабинет Ozon отличает неизвестные суммы от нулевых и помечает неполные группы",()=>{
  const groups=accountGroups([{title:"А",cents:null},{title:"Б",cents:100},{title:"Б",cents:null},
    {title:"В",cents:50},{title:"В",cents:-50}]);
  assert.deepEqual(groups.map(g=>[g.cents,g.partial]),[[null,true],[100,true],[0,false]]);
  assert.deepEqual(accountGroups([]),[]);
});

test("Пустой журнал при пропуске дней не означает отсутствие операций",()=>{
  const complete=journalTiles("ozon",{missingDays:[]},[]);
  assert.equal(complete.pending.cents,0);
  assert.equal(complete.pending.partial,false);
  for(const [market,raw] of [
    ["ozon",{missingDays:["2026-12-01"]}],
    ["wb",{days:{a:{items:{},accountMissing:true}}}],
    ["wb",{days:{a:{}}}],
    ["ym",{days:{a:{items:{}}}}],
  ]) {
    for(const tile of Object.values(journalTiles(market,raw,[]))) {
      assert.equal(tile.cents,null);
      assert.equal(tile.partial,true);
    }
  }
});

test("WB — общие услуги и реклама без привязки разделены, прибыль не меняется",()=>{
  const raw={market:"wb",days:{"2026-12-01":{items:{},account:{lines:{
    services:{"Хранение":-8000},advertising:{"Реклама":-5000},
  }}}}};
  const report=marketSummary(raw);
  const original=structuredClone(report);
  const tiles=journalTiles("wb",raw,report.rows);
  assert.equal(tiles.account.cents,-8000);
  assert.equal(tiles.pending.cents,-5000);
  assert.equal(tiles.pending.count,1);
  assert.deepEqual(report,original);
  assert.equal(marketSummary(raw,new Set(["555"])).rows.length,0);
});

test("Кабинет WB объединяет хранение за разные дни, отделяя нераспределённую рекламу",()=>{
  const day=cents=>({items:{},account:{lines:{storage:{"Хранение":cents},advertising:{"Реклама":-100}}}});
  const raw={market:"wb",days:{"2026-12-02":day(-1710),"2026-12-03":day(-1598)}};
  const {account,pending}=journalTiles(raw.market,raw,marketSummary(raw).rows);
  const groups=accountGroups(account.rows);
  assert.deepEqual(groups.map(g=>[g.title,g.count,g.cents]),[["Хранение",2,-3308]]);
  assert.deepEqual(groups[0].rows.map(r=>[r.day,r.cents,r.source]),[
    ["2026-12-02",-1710,"Финансовый отчёт WB"],["2026-12-03",-1598,"Финансовый отчёт WB"],
  ]);
  assert.equal(pending.cents,-200);
});

test("Кабинет ЯМ группирует услуги по типу с учётом корректировок, исключая строки товаров",()=>{
  const day=cents=>({items:{},realization:{},logistics:{},services:{A:{"placement.json":500}},
    serviceAccount:{"placement.json":cents,"order_processing.json":100}});
  const raw={market:"ym",days:{"2026-12-02":day(1500),"2026-12-03":day(-200)}};
  const {account}=journalTiles(raw.market,raw,marketSummary(raw).rows);
  const groups=accountGroups(account.rows);
  assert.deepEqual(groups.map(g=>[g.title,g.count,g.cents]),[
    ["Размещение товаров",2,-1300],["Обработка заказов",2,-200],
  ]);
  assert.deepEqual(groups[0].rows.map(r=>r.cents),[-1500,200]);
  assert.equal(account.cents,-1500);
});

test("ЯМ — неполные комиссии показываются без фиктивного нуля, известные суммы выделяются",()=>{
  const raw={market:"ym",days:{"2026-12-01":{items:{A:{financeUnallocated:true,sales:0}}}}};
  const {pending}=journalTiles("ym",raw,marketSummary(raw).rows);
  assert.equal(pending.count,1);
  assert.equal(pending.cents,null);
  const mix=journalTiles("ym",raw,[...pending.rows,{scope:"pending",cents:720}]);
  assert.equal(mix.pending.cents,720);
  assert.equal(mix.pending.partial,true);
  const full={market:"ym",days:{"2026-12-01":{items:{},realization:{},logistics:{},services:{},serviceAccount:{"order_processing.json":1234}}}};
  const tiles=journalTiles("ym",full,marketSummary(full).rows);
  assert.equal(tiles.account.cents,-1234);
  assert.equal(tiles.pending.partial,false);
  assert.equal(tiles.pending.cents,0);
});
