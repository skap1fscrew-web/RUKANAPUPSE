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
 const a=cardStockSources({code:'04765'},cached,null,null,'droprise',now);assert.equal(a.ms,0);assert.equal(a.hasMs,false);assert.equal(a.complete,false);
});
test('Физический stock не включает ожидание inTransit, ноль отличается от неизвестного, старый WB скрывается',()=>{
 const ms=source('droprise',[{code:'04765',stock:2,inTransit:50,quantity:52}]),wb={v:2,updatedAt,items:{'04765':{st:5}}},oz={updatedAt,stock:{codes:{'04765':25}}};
 const x=cardStockSources({code:'04765'},ms,oz,wb,'droprise',now);assert.equal(x.ms,2);assert.equal(x.all,32);assert.equal(x.complete,true);
 const stale=cardStockSources({code:'04765'},ms,oz,{...wb,updatedAt:'2026-12-02T10:00:00Z'},'droprise',now);assert.equal(stale.hasWb,false);assert.equal(stale.all,27);assert.equal(stale.complete,false);
 const zero=cardStockSources({code:'04765'},source('droprise',[{code:'04765',stock:0}]),{...oz,stock:{codes:{}}},{...wb,items:{}},'droprise',now);assert.equal(zero.complete,true);assert.equal(zero.all,0);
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
