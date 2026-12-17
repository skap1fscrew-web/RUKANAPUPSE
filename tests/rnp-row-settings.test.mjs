import test from "node:test";
import assert from "node:assert/strict";
import {
  RNP_AUTOMATIC_ROWS, RNP_OZON_ROI, getRnpMetricGroups, getVisibleRnpGroups,
  moveRnpMetricGroup, normalizeRnpRowSettings,
} from "../src/lib/rnpRowSettings.js";

const defaultSettings = normalizeRnpRowSettings(null, RNP_AUTOMATIC_ROWS);
const makeTasks = ids => ids.map(id => ({id,label:id}));
const tasks = makeTasks([...defaultSettings.visible,"ab"]);

test("Группы РНП получают новые вложенные строки без дублирования", () => {
  const grouped = getVisibleRnpGroups(getRnpMetricGroups(tasks,[]),defaultSettings);
  const idsFor = id => grouped.find(group => group.id === id).tasks.map(task => task.id);
  assert.deepEqual(idsFor(RNP_OZON_ROI),[RNP_OZON_ROI,"ozonAccruals","ozonSalesPrice","ozonTax","ozonProfit","sales"]);
  assert.deepEqual(idsFor("roiForecast"),["roiForecast","logistics","redemptionForecast"]);
  assert.deepEqual(idsFor("bloggers"),["bloggers","vykupy","razdachi","stars","wibes","rating"]);
  assert.equal(new Set(grouped.flatMap(group => group.tasks.map(task => task.id))).size,defaultSettings.visible.length);
});

test("Для площадок без фактического ROI выкупы остаются отдельной метрикой", () => {
  const groups = getRnpMetricGroups(tasks.filter(task => !task.id.startsWith("ozon")),[]);
  assert.equal(groups.some(group => group.id === RNP_OZON_ROI),false);
  assert.deepEqual(groups.find(group => group.id === "sales").tasks.map(task => task.id),["sales"]);
});

test("Старые пользовательские настройки сохраняются, видимость и порядок настраиваются отдельно", () => {
  const legacy = normalizeRnpRowSettings(null,["sales","orders","rating","ab","promo"]);
  assert.deepEqual(legacy.visible,["sales","orders","rating","ab","comment","processed"]);
  assert.deepEqual(normalizeRnpRowSettings(null,[]).visible,["comment","processed"]);
  const groups = getRnpMetricGroups(tasks,[]);
  const order = moveRnpMetricGroup(groups,RNP_OZON_ROI,-1);
  const configured = normalizeRnpRowSettings({...legacy,order,hiddenGroups:["bloggers"],expanded:[RNP_OZON_ROI]});
  const shown = getVisibleRnpGroups(getRnpMetricGroups(tasks,configured.order),configured);
  assert.deepEqual(shown.map(group => group.id),[RNP_OZON_ROI,"orders","comment","processed","ab"]);
  assert.deepEqual(shown[0].tasks.map(task=>task.id),["sales"]);
  assert.deepEqual(configured.expanded,[RNP_OZON_ROI]);
});

test("У WB появляется финансовая группа, дальнейшие настройки строк сохраняются", () => {
  const configured = normalizeRnpRowSettings({visible:["orders","sales"]},null,"wb");
  const groups = getVisibleRnpGroups(getRnpMetricGroups(tasks,[]),configured);
  assert.deepEqual(groups.find(group => group.id === RNP_OZON_ROI).tasks.map(task => task.id),
    [RNP_OZON_ROI,"ozonAccruals","ozonSalesPrice","ozonTax","ozonProfit","sales"]);
  const visible = configured.visible.filter(id => id !== "ozonTax");
  assert.deepEqual(normalizeRnpRowSettings({...configured,visible},null,"wb").visible,visible);
});

test("Строка комментария появляется один раз и её можно скрыть", () => {
  const migrated = normalizeRnpRowSettings({visible:["orders"],order:["orders"]});
  assert.deepEqual(migrated.visible,["orders","comment","processed"]);
  assert.deepEqual(normalizeRnpRowSettings(migrated),migrated);
  assert.deepEqual(normalizeRnpRowSettings({...migrated,visible:["orders"]}).visible,["orders"]);
  const groups = getRnpMetricGroups(tasks,[]);
  const roiIndex = groups.findIndex(group => group.id === RNP_OZON_ROI);
  assert.equal(groups[roiIndex + 1].id,"comment");
});
