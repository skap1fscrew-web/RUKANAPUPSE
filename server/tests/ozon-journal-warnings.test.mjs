import test from "node:test";
import assert from "node:assert/strict";
import {journalWarnings} from "../../src/lib/ozonJournalWarnings.js";

test("Полные данные и нулевые суммы не вызывают предупреждение",()=>{
  assert.equal(journalWarnings({missingDays:[],coverage:{}},{profitCents:0,excludedAccrualsCents:0}),null);
  assert.equal(journalWarnings({},{approximate:true}).incomplete,false);
});

test("Отмечаем каждый источник пропусков, даже если итог уже рассчитан",()=>{
  for(const field of ["missingCost","missingTax","missingBeforeSpp","partial","excludedAccrualsCents"]) {
    assert.ok(journalWarnings({},{[field]:1}).incomplete,field);
  }
  for(const report of [{missingDays:["2026-12-10"]},{coverage:{buyoutMissingDays:["2026-12-11"]}},
    {coverage:{productsIncomplete:true}},{coverage:{unallocated:true}}]) {
    assert.ok(journalWarnings(report,{}).incomplete);
  }
  assert.equal(journalWarnings({coverage:{monthlyBuyoutDays:["2026-12-01"]}},{}).incomplete,false);
});

test("Подстановки из расшифровки учитывают возвраты, отбор товара и исключения из ЧП",()=>{
  const costParts=[
    {code:"A",costCents:12000},{code:"A",costCents:-4000},{code:"B",costCents:1000},
    {code:"B",costCents:1500,included:false},{code:"A",costCents:500,costStatus:"sale-day-snapshot"},
    {code:null,costCents:200},
  ].map(row=>({included:true,costStatus:"earlier-snapshot",...row}));
  assert.deepEqual(journalWarnings({costParts},{},true,"A").costs,{count:2,cents:8000});
  assert.equal(journalWarnings({costParts},{},true,"C"),null);
  assert.deepEqual(journalWarnings({costParts},{},true).costs,{count:3,cents:9000});
  assert.deepEqual(journalWarnings({costParts},{},false).costs,{count:4,cents:9200});
  assert.deepEqual(journalWarnings({costParts},{substitutedCount:2,substitutedCents:0}).costs,{count:2,cents:0});
});
