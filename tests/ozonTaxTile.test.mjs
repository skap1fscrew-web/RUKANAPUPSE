import test from "node:test";
import assert from "node:assert/strict";
import {ozonTaxTile} from "../src/lib/ozonTaxTile.js";
import {filterOzonJournal} from "../src/lib/ozonJournalFilter.js";

const first="2026-12-02",second="2026-12-03";
const metric=(taxCents,realizationBeforeSppCents)=>({
  taxCents,realizationBeforeSppCents,realizationCents:100,beforeSppCents:200,missingCost:0,missingTax:0,
});
const a=metric(40,1000),b=metric(180,3000);
const report={
  metrics:{all:metric(220,4000)},dailyMetrics:{[second]:b,[first]:a},
  products:[{code:"A",metrics:a,dailyMetrics:{[first]:a}},{code:"B",metrics:b,dailyMetrics:{[second]:b}}],
  costParts:[],rows:[],
};

test("Доля налога по суммам периода, дни в хронологическом порядке",()=>{
  const tile=ozonTaxTile(report);
  assert.equal(tile.cents,-220);
  assert.equal(tile.base,4000);
  assert.equal(tile.ratio,5.5);
  assert.deepEqual(tile.rows.map(r=>[r.day,r.cents,r.ratio]),[[first,-40,4],[second,-180,6]]);
});

test("Выбор товаров пересчитывает сумму и долю, день без операций не даёт процента",()=>{
  const one=ozonTaxTile(filterOzonJournal(report,new Set(["B"])));
  assert.equal(one.cents,-180);
  assert.equal(one.ratio,6);
  assert.deepEqual(one.rows[0],{day:first,cents:0,base:0,ratio:null});
  assert.deepEqual(ozonTaxTile(filterOzonJournal(report,new Set(["A","B"]))),ozonTaxTile(report));
});

test("Пропуски в отчётах не подменяют налог нулём или частичной суммой",()=>{
  for(const gap of [{missingDays:[first],dailyMetrics:{[second]:b}},{coverage:{buyoutMissingDays:[first]}}]){
    const tile=ozonTaxTile({...report,...gap});
    assert.equal(tile.cents,null);
    assert.equal(tile.ratio,null);
    assert.deepEqual(tile.rows[0],{day:first,cents:null,base:null,ratio:null});
    assert.equal(tile.rows[1].ratio,6);
  }
  for(const problem of [{missingTax:1},{missingCost:1},{taxCents:null}]){
    const tile=ozonTaxTile({metrics:{all:{...a,...problem}}});
    assert.equal(tile.cents,null);
    assert.equal(tile.ratio,null);
  }
});

test("При корректировке знак сохраняется, для неположительной или неизвестной базы доли нет",()=>{
  for(const base of [null,0,-200,1000]){
    const tile=ozonTaxTile({metrics:{all:metric(-20,base)}});
    assert.equal(tile.cents,20);
    assert.equal(tile.ratio,base>0?-2:null);
  }
});
