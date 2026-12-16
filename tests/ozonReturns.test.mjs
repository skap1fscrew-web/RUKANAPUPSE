import test from "node:test";
import assert from "node:assert/strict";
import {ozonReturns} from "../src/lib/ozonReturns.js";
import {dashboardOrder} from "../src/lib/dashboardOrder.js";
import {filterOzonJournal} from "../src/lib/ozonJournalFilter.js";

test("Возвраты появляются за реализацией и сохраняют настроенную позицию",()=>{
  const ids=["profit","realization","returns","marketplaceBuyouts","roi"];
  const old=["roi","profit","realization","marketplaceBuyouts"];
  assert.deepEqual(dashboardOrder(ids,old),["roi","profit","realization","returns","marketplaceBuyouts"]);
  assert.deepEqual(dashboardOrder(ids,["profit","realization","roi"]),ids);
  assert.deepEqual(dashboardOrder(ids,["returns",...old]),["returns",...old]);
  assert.deepEqual(dashboardOrder(old,["returns",...old]),old);
});

test("Возвраты по цене реализации, с группировкой по артикулу и фильтром товаров",()=>{
  const a={code:"001",cents:-10025,units:2,beforeSppCents:-20000,included:false};
  const b={code:"002",kind:"buyoutReturn",cents:-2150,beforeSppCents:-3500,units:1};
  const report={costParts:[a,b,{...a,units:1},{...a,reversal:true},{...a,cents:1500},
    {...b,kind:"buyout",cents:10000}],products:[{code:"001",metrics:{}},{code:"002",metrics:{}}],rows:[]};
  assert.deepEqual(ozonReturns(report),{cents:23550,units:4,rows:[
    {code:"001",cents:20050,units:3},{code:"002",cents:3500,units:1}]});
  assert.equal(ozonReturns(filterOzonJournal(report,new Set(["002"]))).cents,3500);
  assert.equal(ozonReturns(filterOzonJournal(report,new Set(["001","002"]))).units,4);
});

test("Архив с продажами и возвратами не подменяет возврат чистой выручкой",()=>{
  const item={archive:true,code:"12345",cents:15500,sold:3,returned:2,refundCents:8750};
  assert.equal(ozonReturns({costParts:[item]}).cents,8750);
  assert.equal(ozonReturns({costParts:[{...item,refundCents:null}]}).cents,null);
  assert.equal(ozonReturns({costParts:[{...item,refundCents:null}]}).units,2);
});

test("Нет операций, частичные данные и неизвестные суммы различаются",()=>{
  assert.deepEqual(ozonReturns({costParts:[]}),{rows:[],units:0,cents:0});
  const costParts=[{cents:-240,sku:"113",units:1}];
  for(const gap of [{missingDays:["2026-10-01"]},{coverage:{buyoutMissingDays:["2026-10-01"]}},{rows:[{unconfirmedTax:true}]}]){
    const r=ozonReturns({...gap,costParts});
    assert.equal(r.units,null);
    assert.equal(r.cents,null);
    assert.equal(r.rows[0].code,"SKU 113");
  }
  assert.equal(ozonReturns({costParts:[{kind:"buyoutReturn",cents:-321,units:1}]}).cents,null);
  assert.equal(ozonReturns({costParts:[{cents:-321,units:null}]}).units,null);
});
