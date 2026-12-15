import test from "node:test";
import assert from "node:assert/strict";
import {journalTiles,operationLabel} from "../src/lib/journalTiles.js";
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
