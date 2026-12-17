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
  assert.deepEqual(base.expanded,["priceBefore"]);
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

test("Перенос между строками и на верхний уровень сохраняется без потери метрик", () => {
  const profile = normalizeRnpRowSets(null,groups,defaults);
  const base = getActiveRnpRowSet(profile);
  const insert = moveRnpTreeItem(base.tree,"orderSum","priceAfter","before");
  const drop = moveRnpTreeItem(insert,"comment","orders","inside");
  const tree = moveRnpTreeItem(drop,"priceDisc",null,"after");
  const saved = serialize({activeId:"base",sets:[{...base,tree}]});
  const restored = normalizeRnpRowSets(saved,groups,defaults);
  assert.deepEqual(restored, saved);
  assert.deepEqual(tree.find(node => node.id === "orders").rows,["comment"]);
  assert.deepEqual(tree.find(node => node.id === "priceBefore").rows,["orderSum","priceAfter"]);
  assert.equal(tree.at(-1).id,"priceDisc");
  assert.deepEqual(tree.flatMap(node => [node.id,...node.rows]).sort(),[...ids].sort());
  assert.equal(moveRnpTreeItem(tree,"orders","stock","after"),tree);
});

test("Старая папка с переставленной главной строкой сохраняет цифры и порядок деталей",()=>{
  const saved={sets:[{id:"base",tree:[{id:"folder:priceBefore",rows:["priceDisc","priceBefore","priceAfter"]}],expanded:["folder:priceBefore"],visible:ids}]};
  const profile=normalizeRnpRowSets(saved,groups,defaults);
  const base=profile.sets[0];
  assert.deepEqual(normalizeRnpRowSets(serialize(profile),groups,defaults),profile);
  assert.deepEqual(base.expanded,["priceBefore"]);
  const tree=moveRnpTreeItem(base.tree,"priceAfter","priceDisc","before");
  const [price]=getRnpTableGroups({...base,tree},catalog);
  assert.equal(price.head.id,"priceBefore");
  assert.deepEqual(price.details.map(row=>row.id),["priceAfter","priceDisc"]);
  assert.equal(moveRnpTreeItem(tree,"priceBefore","priceDisc","inside"),tree);
});
test("Любая отдельная метрика принимает вложения, вынос и скрытие не теряют данные",()=>{
  const tree=moveRnpTreeItem([{id:"comment",rows:[]},{id:"stock",rows:[]}],"stock","comment","inside");
  const set={id:"custom",name:"Тест",rows:["comment","stock"],tree,expanded:["comment"]};
  const profile=normalizeRnpRowSets({sets:[set],activeId:set.id},groups,defaults);
  const [group]=getRnpTableGroups(getActiveRnpRowSet(profile),catalog);
  assert.equal(group.head.id,"comment");
  assert.equal(group.details[0].id,"stock");
  assert.equal(getRnpTableGroups({...set,rows:["stock"]},catalog)[0].head.id,"stock");
  assert.deepEqual(moveRnpTreeItem(tree,"stock","comment","after"),[{id:"comment",rows:[]},{id:"stock",rows:[]}]);
});

test("После удаления активного набора возвращается базовый, пустой набор остаётся пустым", () => {
  const empty = {id:"blank",name:"Мой набор",rows:[]};
  const saved = {activeId:"deleted",sets:[empty]};
  const profile = normalizeRnpRowSets(saved,groups,defaults);
  assert.equal(profile.activeId,"base");
  assert.deepEqual(profile.sets[1],empty);
  assert.deepEqual(getRnpTableGroups(profile.sets[1],catalog),[]);
});

test("Обработано добавляется после комментария один раз, личный выбор сохраняется", () => {
  for (const market of ["wb","ozon","ym"]) {
    const metrics=getRnpMetricGroups([...tasks,{id:"processed",label:"Обработано"}],[]);
    const migrate=s=>normalizeRnpRowSets(s,metrics,normalizeRnpRowSettings(null,null,market));
    const profile=migrate({sets:[{id:"base",tree:[{id:"comment"},{id:"orders"}],visible:["comment","orders"]},{id:"mine",name:"Мои",rows:["orders"]}]});
    const [base,mine]=profile.sets;
    assert.deepEqual(base.tree.slice(0,2).map(t=>t.id),["comment","processed"]);
    assert.ok(base.visible.includes("processed"));
    assert.deepEqual(mine.rows,["orders"]);
    base.visible=["orders"];
    assert.deepEqual(migrate(serialize(profile)).sets[0].visible,["orders"]);
  }
});

test('Факт Ozon идёт за выкупами и сохраняет отключение в личном наборе',()=>{
  const metrics=getRnpMetricGroups(['ozonRoi','sales','actualRedemption','redemptionForecast'].map(id=>({id,label:id})),[]);
  const legacy=normalizeRnpRowSettings({visible:['sales','redemptionForecast']},null,'ozon');
  const profile=normalizeRnpRowSets({activeId:'own',sets:[{
    id:'own',name:'Личный',rows:['sales','redemptionForecast'],
    tree:[{id:'sales',rows:[]},{id:'redemptionForecast',rows:[]}]
  }]},metrics,legacy);
  const own=getActiveRnpRowSet(profile);
  assert.deepEqual(own.tree.slice(0,3).map(n=>n.id),['sales','actualRedemption','redemptionForecast']);
  assert.ok(own.rows.includes('actualRedemption'));
  own.rows=own.rows.filter(id=>id!=='actualRedemption');
  assert.ok(!getActiveRnpRowSet(normalizeRnpRowSets(profile,metrics,legacy)).rows.includes('actualRedemption'));
});
