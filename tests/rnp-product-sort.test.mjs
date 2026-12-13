import test from "node:test";
import assert from "node:assert/strict";
import { makeRnpGroups, rnpAbcKey, sortRnpProducts, totalStockValue } from "../src/lib/rnpGroups.js";

test("Общий остаток суммирует оба склада и отличает ноль от пропуска", () => {
  assert.equal(totalStockValue(0, 0), 0);
  assert.equal(totalStockValue("17", 5), 22);
  assert.equal(totalStockValue(null, 15), null);
  assert.equal(totalStockValue(12, undefined), null);
  assert.equal(totalStockValue(NaN, 15), null);
});

test("Сортировка по остатку сохраняет весь список, включая нули и товары без данных", () => {
  const products = Array.from({length: 14}, (_, id) => ({id, stock: id === 4 ? null : id}));
  const sorted = sortRnpProducts(products, "stock", p => p.stock);
  assert.deepEqual(sorted.map(p => p.id), [13,12,11,10,9,8,7,6,5,3,2,1,0,4]);
  assert.equal(products[0].id, 0);
  assert.equal(sortRnpProducts(products, null), products);
});

test("ROI идёт от убытка к прибыли без порога, равные значения и пропуски сохраняют свой порядок", () => {
  const products = [null, 20, -8, 41, 0, 20, undefined].map((roi,id) => ({id,roi}));
  const sorted = sortRnpProducts(products, "roi", p => p.roi);
  assert.deepEqual(sorted.map(p => p.id), [2,4,1,5,3,0,6]);
});

test("Сортировка применяется внутри выбранной группы, свои условия по ROI остаются доступны", () => {
  const products = [{id:"a"}, {id:"b"}, {id:"c"}];
  const metrics = new Map(products.map(({id},i) => [id, {linked:true,roi:[30,10,-1][i]}]));
  const groups = makeRnpGroups(products, metrics, "ozon", {name:"До 20%",metric:"roi",operator:"lt",limit:20},
    {[rnpAbcKey("ozon","a")]:"A", [rnpAbcKey("ozon","b")]:"A"});
  assert.deepEqual(groups.map(group => group.id), ["all", "abc", "price", "ads", "noorders", "custom"]);
  const abc = groups.find(group => group.id === "abc");
  assert.deepEqual(sortRnpProducts(abc.ids, "roi", id => metrics.get(id).roi), ["b","a"]);
  assert.deepEqual(groups.find(group => group.id === "custom").ids, ["c","b"]);
});

test("Быстрая группа A использует ABC площадки независимо от наличия метрик в РНП", () => {
  const products = [{id:"a"}, {id:"b"}];
  const settings = {[rnpAbcKey("ozon","a")]:"A", [rnpAbcKey("wb","b")]:"A"};
  const metrics = new Map([["b", {linked:true,stock:10,units:0}]]);
  const ozon = makeRnpGroups(products, metrics, "ozon", null, settings);
  const wb = makeRnpGroups(products, metrics, "wb", null, settings);
  assert.deepEqual(ozon.find(group => group.id === "abc").ids, ["a"]);
  assert.deepEqual(wb.find(group => group.id === "abc").ids, ["b"]);
  assert.deepEqual(ozon.find(group => group.id === "noorders").ids, ["b"]);
});
