import test from "node:test";
import assert from "node:assert/strict";
import {getRnpMetricGroups, normalizeRnpRowSettings, rnpAdCarts} from "../src/lib/rnpRowSettings.js";
import {normalizeRnpRowSets,getRnpRowCatalog,getRnpTableGroups} from "../src/lib/rnpRowSets.js";

test("Корзины РК появляются под кликами в старом базовом наборе без изменения личного набора",()=>{
 const old=["internal","drr","adViews","adClicks","adCtr"];
 const groups=getRnpMetricGroups([...old,"adCarts"].map(id=>({id,label:id})),[]);
 const folder="folder:internal";
 const saved={activeId:"custom",sets:[{id:"base",tree:[{id:folder,rows:old}],visible:old,expanded:[folder]},
   {id:"custom",name:"Только клики",rows:["adClicks"]}]};
 const legacy=normalizeRnpRowSettings({visible:old});
 const profile=normalizeRnpRowSets(saved,groups,legacy);
 const [base,custom]=profile.sets;
 assert.deepEqual(getRnpTableGroups(base,getRnpRowCatalog(groups))[0].details.map(x=>x.id),["drr","adViews","adClicks","adCarts","adCtr"]);
 assert.deepEqual(custom,saved.sets[1]);
 assert.deepEqual(base.expanded,["internal"]);
 base.visible=old;
 assert.deepEqual(normalizeRnpRowSets(profile,groups,legacy),profile);
 saved.sets[0].visible=[];
 assert.deepEqual(normalizeRnpRowSets(saved,groups,legacy).sets[0].visible,[]);
});

test("Нет отчёта, старые снимки и пропуски не показываются как нулевые корзины",()=>{
 const meta={complete:true,cartsComplete:true};
 const items={10:{carts:0},11:{carts:5},12:{clicks:31}};
 assert.equal(rnpAdCarts(meta,items,10),0);
 assert.equal(rnpAdCarts(meta,items,11),5);
 assert.equal(rnpAdCarts(meta,items,12),null);
 assert.equal(rnpAdCarts(meta,{},10),0);
 assert.equal(rnpAdCarts({complete:true},{},10),null);
 assert.equal(rnpAdCarts({complete:false},items,11),null);
 assert.equal(rnpAdCarts(meta,items,""),null);
 assert.equal(rnpAdCarts(meta,null,10),null);
});
