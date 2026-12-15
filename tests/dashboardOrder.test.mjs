import test from "node:test";
import assert from "node:assert/strict";
import {dashboardOrder, moveDashboard} from "../src/lib/dashboardOrder.js";

const ids = ["orders","profit","roi","margin"];

test("Сводка сохраняет штатный порядок без настроек, отбрасывает повторы и добавляет новые плитки", () => {
  for (const saved of [null, {}, "orders", []]) assert.deepEqual(dashboardOrder(ids,saved),ids);
  assert.deepEqual(dashboardOrder(ids,["roi","statistics","roi","old","profit"]),["roi","profit","orders","margin"]);
});

test("Перенос между краями сохраняет позицию скрытых плиток в общем списке", () => {
  const moved = moveDashboard(ids,3,0);
  assert.deepEqual(moved,["margin","orders","profit","roi"]);
  assert.deepEqual(moved.filter(id=>id!=="orders"),["margin","profit","roi"]);
  assert.deepEqual(dashboardOrder(ids,JSON.parse(JSON.stringify(moved))),moved);
  assert.deepEqual(moveDashboard(moved,0,3),ids);
  assert.deepEqual(moveDashboard(ids,1,2),["orders","roi","profit","margin"]);
  for (const [from,to] of [[0,-1],[3,4],[1,1],[-1,0]]) assert.equal(moveDashboard(ids,from,to),ids);
});
