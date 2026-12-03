import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {OWN_WAREHOUSES,scopedMsStock,cardStockSources} from '../../src/lib/projectStock.js';
const bundle=await build({entryPoints:[new URL('../../supabase/functions/ms-stock/stock.ts',import.meta.url).pathname],bundle:true,format:'esm',platform:'node',write:false});
const {collectMsStock}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const now=Date.parse('2026-12-02T18:00:00Z'),updatedAt=new Date(now).toISOString();
const source=(project,items=[])=>({v:3,project,storeId:OWN_WAREHOUSES[project].id,updatedAt,items});
test('Кэш одежды, старый v2 и неверный ID не попадают в Дропрайс, даже при совпадающем коде',()=>{
 const cached=source('melori',[{code:'04765',stock:999}]);assert.equal(scopedMsStock(cached,'droprise'),null);
 assert.equal(scopedMsStock({...cached,v:2},'melori'),null);assert.equal(scopedMsStock({...cached,project:'droprise'},'droprise'),null);
 const a=cardStockSources({product:{code:'04765'},msData:cached,project:'droprise',now});
 assert.equal(a.own,null);assert.equal(a.total,null);assert.equal(a.complete,false);
});
test('Остатки берутся со складов площадок и МС, включая оба направления доставки без повтора остатков FBS',()=>{
 const code='04765';
 const msData=source('droprise',[{code:code+'_S',stock:2,inTransit:50,quantity:52},{code:code+'_M',stock:1}]);
 const wbData={v:2,updatedAt,items:{[code]:{st:5}},transit:{items:{[code]:{st:99,to:2,from:1}}}};
 const ozData={updatedAt,stockSnapshotAt:updatedAt,stockCoverage:{stock:true,to:true,from:true},stockOnHand:{[code]:25},stock:{codes:{[code]:24}},way:{to:{codes:{[code]:3}},from:{codes:{[code]:1}}}};
 const ymData={code,updatedAt,stock:4,to:1,from:1};
 const input={product:{code},msData,ozData,wbData,ymData,project:'droprise',now};
 const x=cardStockSources(input);
 assert.deepEqual([x.own,x.marketStocks,x.stock,x.to,x.from,x.total,x.complete],[3,34,37,6,3,46,true]);
 const stale=cardStockSources({...input,wbData:{...wbData,updatedAt:'2026-12-02T10:00:00Z'}});
 assert.deepEqual([stale.markets[0].stock,stale.total,stale.complete],[null,38,false]);
 const failure=cardStockSources({...input,ozData:{...ozData,stockCoverage:{stock:true,to:true,from:false}},ymData:{...ymData,code:'99999'}});
 assert.deepEqual([failure.markets[1].from,failure.markets[2].stock,failure.total,failure.complete],[null,null,39,false]);
 const lateOzon=cardStockSources({...input,ozData:{...ozData,stockSnapshotAt:'2026-12-02T10:00:00Z'}});
 assert.deepEqual([lateOzon.markets[1].stock,lateOzon.total,lateOzon.complete],[null,17,false]);
 const zero=cardStockSources({...input,product:{code:'00000'},msData:source('droprise',[{code:'00000',stock:0}]),ymData:{...ymData,code:'00000',stock:0,to:0,from:0}});
 assert.deepEqual([zero.total,zero.complete],[0,true]);
});
test('МС: склад выбирается по ID проекта; отчёт и приёмки фильтруются этим же складом',async()=>{
 for(const project of ['droprise','melori']){const id=OWN_WAREHOUSES[project].id;let receiptCalls=0;
  const fetcher=async url=>{const u=new URL(url);if(u.pathname.endsWith('/store/'+id))return Response.json({id,name:project==='droprise'?'Основной склад / Электроника':'НАШ СКЛАД / Одежда'});
   assert.ok(u.searchParams.get('filter').includes('/entity/store/'+id));
   if(u.pathname.endsWith('/stock/all')){assert.equal(u.searchParams.get('quantityMode'),'all');return Response.json({meta:{size:2},rows:[{meta:{href:'https://ms/entity/product/p'},code:'04765',name:'Весы',stock:2,reserve:0,inTransit:50,quantity:52,price:200000},{meta:{href:'https://ms/entity/product/other'},code:'99999',stock:999}]});}
   receiptCalls++;assert.ok(u.searchParams.get('filter').includes('applicable=true'));return Response.json({rows:[{moment:'2026-11-25 12:00:00',positions:{rows:[{assortment:{code:'04765'},price:479000}]}}]});
  };
  const result=await collectMsStock('test',project,['04765'],{fetcher});assert.equal(result.project,project);assert.equal(result.storeId,id);assert.equal(result.store,OWN_WAREHOUSES[project].name);assert.equal(result.items.length,1);assert.equal(result.items[0].stock,2);assert.equal(result.items[0].inTransit,50);assert.equal(result.items[0].cost,4790);assert.equal(receiptCalls,1);
 }
});
test('Ошибка или неполный отчёт МС не возвращают успешный нулевой остаток',async()=>{
 const id=OWN_WAREHOUSES.droprise.id;
 await assert.rejects(collectMsStock('test','other',[],{fetcher:()=>{throw Error('Не должен вызываться');}}),/PROJECT/);
 await assert.rejects(collectMsStock('test','droprise',['04765'],{fetcher:async url=>String(url).includes('/entity/store/')?Response.json({id,name:'Склад'}):new Response('',{status:503})}),/HTTP_503/);
 await assert.rejects(collectMsStock('test','droprise',['04765'],{fetcher:async url=>String(url).includes('/entity/store/')?Response.json({id,name:'Склад'}):Response.json({meta:{size:1},rows:[]})}),/INCOMPLETE/);
});
