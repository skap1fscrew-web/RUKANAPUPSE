import test from "node:test";
import assert from "node:assert/strict";
import { makeRnpGroups, rnpAbcKey, sortRnpProducts, stockDisplay, wbStockLookup } from "../src/lib/rnpGroups.js";

test("Остаток ВБ находится по очищенному номеру или единственной карточке каталога", () => {
  const products = [{code:"06202",wb:" 1416311748 "},{code:"06153",wb:""},{code:"06281"}];
  const find = wbStockLookup(products, [{code:"06153",wb:"1176079711"},{code:"06281",wb:"2442165336"}]);
  const items = {"1416311748":30,"1176079711":111};
  assert.equal(stockDisplay(5,items[find(products[0])]).value,35);
  assert.equal(items[find(products[1])],111);
  assert.equal(stockDisplay(98,items[find(products[2])]).partial,true);
  assert.equal(wbStockLookup(products, null)(products[1]),"");
});

test("Не подставляем неоднозначный номер ВБ или номер другого артикула", () => {
  const find=wbStockLookup([{code:"5",wb:" 42"}],[
    {code:"1",wb:"41"},{code:"1",wb:"51"},{code:"2",wb:"42"},
    {code:"3",wb:"43"},{code:"4",wb:"43"}]);
  for (const code of ["1","2","3","4"]) assert.equal(find({code}),"");
  assert.equal(find({code:"1",wb:" 51"}),"51");
});

test("Общий остаток суммирует оба склада и отличает ноль от пропуска", () => {
  assert.deepEqual(stockDisplay(0, 0), {value:0, partial:false, warehouse:0, platform:0});
  assert.equal(stockDisplay("17", 5).value, 22);
  assert.deepEqual(stockDisplay(5, 0), {value:5, partial:false, warehouse:5, platform:0});
  assert.deepEqual(stockDisplay(5, undefined), {value:5, partial:true, warehouse:5, platform:null});
  assert.deepEqual(stockDisplay(null, 15), {value:15, partial:true, warehouse:null, platform:15});
  assert.deepEqual(stockDisplay(0, ""), {value:0, partial:true, warehouse:0, platform:null});
  assert.deepEqual(stockDisplay(NaN, undefined), {value:null, partial:false, warehouse:null, platform:null});
});

test("Сортировка учитывает известную часть остатка", () => {
  const rows = [[null,null],[0,0],[1,2],[5,null],[null,8]];
  assert.deepEqual(sortRnpProducts(rows, "stock", pair=>stockDisplay(...pair).value),
    [[null,8],[5,null],[1,2],[0,0],[null,null]]);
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
