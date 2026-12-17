import test from 'node:test';
import assert from 'node:assert/strict';
import {transitValue} from '../src/lib/rnpTransit.js';
import {normalizeRnpRowSets} from '../src/lib/rnpRowSets.js';
import {getRnpMetricGroups,normalizeRnpRowSettings} from '../src/lib/rnpRowSettings.js';
import {ozonTransit} from '../server/rnp-transit.mjs';

const day='2026-12-16',at='2026-12-15T21:15:00Z',code='06285';
const base={day,code,direction:'to'};
test('WB использует один общий отчёт, без прибавления складского снимка',()=>{
 const params={...base,market:'wb',nm:12,stock:{transit:{12:{to:2}}},archive:{at,items:{12:{to:2}},byCode:{[code]:{to:5,from:0}}}};
 assert.deepEqual(transitValue(params),{value:5,at});
 assert.equal(transitValue({...params,direction:'from'}).value,0);
 assert.equal(transitValue({...params,archive:null}),null);
 assert.equal(transitValue({...params,day:'2026-12-17'}),null);
 const wbWay={updatedAt:'2026-12-16T12:00:00Z',v:2,transit:{items:{12:{to:8}}}};
 assert.equal(transitValue({...params,wbWay}).value,8);
});
test('Ozon привязан к дню снимка в Москве и флагам полноты',async()=>{
 const days=await ozonTransit({query:async()=>({rows:[{at_time:at,coverage:{to:true,from:false},outgoing:{[code]:7},incoming:{[code]:1}}]})},'melori',day,day);
 const params={...base,market:'ozon',archive:days[day]};
 assert.equal(transitValue(params).value,7);
 assert.equal(transitValue({...params,direction:'from'}),null);
 assert.equal(transitValue({...params,day:'2026-12-15'}),null);
 assert.equal(transitValue({...params,ozData:{stockSnapshotAt:'2026-12-16T12:00:00Z',stockCoverage:{to:true},way:{to:{codes:{}}}}}).value,0);
});
test('ЯМ различает нулевое количество и отсутствие снимка',()=>{
 const params={...base,market:'ym',archive:{at,to:{},from:{[code]:3}}};
 assert.equal(transitValue(params).value,0);
 assert.equal(transitValue({...params,direction:'from'}).value,3);
 assert.equal(transitValue({...params,archive:null}),null);
});
test('Новые строки идут перед себестоимостью без изменения личного порядка и повторного включения',()=>{
 const ids=['totalStock','ownStock','stock','inventoryCost'],tree=[{id:ids[0],rows:ids.slice(1)}];
 const groups=getRnpMetricGroups([...ids,'toClient','fromClient'].map(id=>({id,label:id})),[]);
 const migrate=s=>normalizeRnpRowSets(s,groups,normalizeRnpRowSettings(null));
 const result=migrate({sets:[{id:'base',tree,visible:ids},{id:'mine',name:'Сергей',tree,rows:ids}]});
 for(const set of result.sets){
  assert.deepEqual(set.tree[0].rows,['ownStock','stock','toClient','fromClient','inventoryCost']);
  assert.ok((set.visible||set.rows).includes('fromClient'));
 }
 result.sets[1].rows=ids;
 assert.deepEqual(migrate(result).sets[1].rows,ids);
});
