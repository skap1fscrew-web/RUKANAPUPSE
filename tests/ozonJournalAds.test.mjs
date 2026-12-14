import test from "node:test";
import assert from "node:assert/strict";
import {advertisingMetrics} from "../src/lib/ozonJournalAds.js";

const days=["2026-11-01","2026-11-02"];
const report={from:days[0],to:days[1],missingDays:[],rows:[
  {scope:"item",code:"A",kind:"advertising",cents:-10000},
  {scope:"item",code:"A",category:"ads",kind:"other",cents:1000},
  {scope:"item",code:"B",category:"ads",cents:-2000},
  {scope:"account",category:"ads",cents:-4500},
  {scope:"pending",category:"ads",cents:500},
  {scope:"account",category:"fees",kind:"advertising",cents:-6500},
  {scope:"item",code:"A",kind:"logistics",cents:-2200}
]};
test("Реклама совпадает с группой журнала, включая компенсации и разницу по кликам",()=>{
  assert.deepEqual(advertisingMetrics(report,300000),{expenseCents:15000,ratio:5});
  assert.deepEqual(advertisingMetrics(report,200000,true),{expenseCents:11000,ratio:5.5});
  assert.deepEqual(advertisingMetrics(report,100000,true,"A"),{expenseCents:9000,ratio:9});
  assert.deepEqual(advertisingMetrics(report,40000,true,"B"),{expenseCents:2000,ratio:5});
});
test("При возврате рекламных средств сохраняется знак, без реализации ДРР не определена",()=>{
  const credit={...report,rows:[{kind:"advertising",cents:300}]};
  assert.deepEqual(advertisingMetrics(credit,10000),{expenseCents:-300,ratio:-3});
  for(const value of [0,null,undefined,-500])assert.deepEqual(advertisingMetrics(report,value),{expenseCents:15000,ratio:null});
});
test("Нулевые расходы и отсутствие данных различаются",()=>{
  assert.deepEqual(advertisingMetrics({...report,rows:[]},10000),{expenseCents:0,ratio:0});
  assert.deepEqual(advertisingMetrics({...report,missingDays:days},null),{expenseCents:null,ratio:null});
  assert.deepEqual(advertisingMetrics({...report,rows:[{kind:"advertising",cents:null}]},10000),{expenseCents:null,ratio:null});
});
