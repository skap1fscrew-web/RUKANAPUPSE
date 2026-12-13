import assert from "node:assert/strict";
import test from "node:test";
import { getRnpMetricGroups, getVisibleRnpGroups, normalizeRnpRowSettings } from "../src/lib/rnpRowSettings.js";
import {
  getActiveRnpRowSet, getRnpRowCatalog, getRnpTableGroups, getVisibleRnpRowIds,
  moveRnpTreeItem, normalizeRnpRowSets, reorderRnpItems,
} from "../src/lib/rnpRowSets.js";

const ids = ["orders","orderSum","priceBefore","priceAfter","priceDisc","totalStock","stock","comment"];
const tasks = ids.map(id => ({id,label:id}));
const groups = getRnpMetricGroups(tasks,[]);
const catalog = getRnpRowCatalog(groups);
const defaults = normalizeRnpRowSettings({visible:ids});
const serialize = value => JSON.parse(JSON.stringify(value));

test("Базовый набор переносит порядок, видимость и раскрытие старых групп", () => {
  const legacy = normalizeRnpRowSettings({
    order:["totalStock","priceBefore","orders","comment"],
    visible:["orderSum","priceAfter","priceDisc","totalStock","stock","comment"],
    hiddenGroups:["totalStock"],
    expanded:["priceBefore"],
  });
  const previous = getVisibleRnpGroups(getRnpMetricGroups(tasks,legacy.order),legacy);
  const base = getActiveRnpRowSet(normalizeRnpRowSets(null,groups,legacy));
  const shown = getRnpTableGroups(base,catalog);
  assert.deepEqual(base.expanded,["folder:priceBefore"]);
  assert.deepEqual(shown.map(group => [group.head.id,...group.details.map(row => row.id)]),
    previous.map(group => group.tasks.map(row => row.id)));
});

test("Пользовательский набор показывает независимые метрики в выбранном порядке", () => {
  const profile = normalizeRnpRowSets({
    activeId:"custom",
    sets:[{id:"custom",name:" Цены и заказы ",rows:["priceAfter","orderSum","priceAfter","removed"]}],
  },groups,defaults);
  const selected = getActiveRnpRowSet(profile);
  assert.equal(selected.name,"Цены и заказы");
  assert.deepEqual(getVisibleRnpRowIds(selected),["priceAfter","orderSum"]);
  const reordered = {...selected,rows:reorderRnpItems(selected.rows,1,-1)};
  const shown = getRnpTableGroups(reordered,catalog);
  assert.deepEqual(shown.map(group => group.head.id),["orderSum","priceAfter"]);
  assert.ok(shown.every(group => group.details.length === 0));
  assert.deepEqual(selected.rows,["priceAfter","orderSum"]);
});

test("Перенос между папками и на верхний уровень сохраняется без потери метрик", () => {
  const profile = normalizeRnpRowSets(null,groups,defaults);
  const base = getActiveRnpRowSet(profile);
  const insert = moveRnpTreeItem(base.tree,"orderSum","priceAfter","before");
  const drop = moveRnpTreeItem(insert,"comment","folder:orders","inside");
  const tree = moveRnpTreeItem(drop,"priceDisc",null,"after");
  const saved = serialize({activeId:"base",sets:[{...base,tree}]});
  const restored = normalizeRnpRowSets(saved,groups,defaults);
  assert.deepEqual(restored, saved);
  assert.deepEqual(tree.find(node => node.id === "folder:orders").rows,["orders","comment"]);
  assert.deepEqual(tree.find(node => node.id === "folder:priceBefore").rows,["priceBefore","orderSum","priceAfter"]);
  assert.equal(tree.at(-1).id,"priceDisc");
  assert.deepEqual(tree.flatMap(node => node.rows ?? [node.id]).sort(),[...ids].sort());
  assert.equal(moveRnpTreeItem(tree,"folder:orders","stock","after"),tree);
});

test("Перестановка папки и её заглавной метрики сохраняет порядок вложенных строк", () => {
  const base = getActiveRnpRowSet(normalizeRnpRowSets(null,groups,defaults));
  const moved = moveRnpTreeItem(base.tree,"folder:priceBefore","folder:orders","before");
  const tree = moveRnpTreeItem(moved,"priceBefore","priceDisc","after");
  const [price] = getRnpTableGroups({...base,tree},catalog);
  assert.equal(price.id,"folder:priceBefore");
  assert.equal(price.head,null);
  assert.deepEqual(price.details.map(row => row.id),["priceAfter","priceDisc","priceBefore"]);
});

test("После удаления активного набора возвращается базовый, пустой набор остаётся пустым", () => {
  const empty = {id:"blank",name:"Мой набор",rows:[]};
  const saved = {activeId:"deleted",sets:[empty]};
  const profile = normalizeRnpRowSets(saved,groups,defaults);
  assert.equal(profile.activeId,"base");
  assert.deepEqual(profile.sets[1],empty);
  assert.deepEqual(getRnpTableGroups(profile.sets[1],catalog),[]);
});
