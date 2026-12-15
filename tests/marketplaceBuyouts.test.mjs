import test from "node:test";
import assert from "node:assert/strict";
import {dashboardOrder} from "../src/lib/dashboardOrder.js";
import {marketplaceBuyouts} from "../src/lib/marketplaceBuyouts.js";

test("Старые настройки получают выкупы за реализацией, ручное перемещение сохраняется",()=>{
  const ids=["profit","orders","realization","marketplaceBuyouts","roi"];
  const saved=["orders","roi","realization","profit"];
  assert.deepEqual(dashboardOrder(ids,saved),["orders","roi","realization","marketplaceBuyouts","profit"]);
  const moved=["marketplaceBuyouts",...saved];
  assert.deepEqual(dashboardOrder(ids,moved),moved);
  assert.deepEqual(dashboardOrder(saved,moved),saved);
});

test("Выкупы сгруппированы по коду и цене до СПП, возвраты вычитаются один раз",()=>{
  const buy={kind:"buyout",code:"00001",units:2,beforeSppCents:12000,cents:7400};
  const rows=marketplaceBuyouts([buy,{...buy,kind:"sale"},{...buy,kind:"buyoutReturn",units:1,beforeSppCents:-6000},
    {...buy,code:"00002"},{...buy,code:null,sku:"123",beforeSppCents:null}]);
  assert.deepEqual(rows,[{code:"00002",units:2,cents:12000},{code:"00001",units:1,cents:6000},
    {code:"SKU 123",units:2,cents:null}]);
  assert.deepEqual(marketplaceBuyouts([]),[]);
});
