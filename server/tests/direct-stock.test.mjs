import test from 'node:test';
import assert from 'node:assert/strict';
import {directQuantities,collectYandexStock,startYandexStock} from '../direct-stock.mjs';
test('Остатки берутся из WB, FBO Ozon и ЯМ без повторного FBS',()=>{
 const stock=directQuantities([{code:'01',wb:'10'}],{wb:{payload:{rows:[{nmId:10,quantity:3}]}},ozon:{payload:{products:[{offer_id:'01',stocks:{stocks:[{source:'fbo',sku:1,present:4},{source:'fbs',sku:2,present:99}]}}]}}},{items:{'01':5}});
 assert.deepEqual(stock,{wb:{'01':3},ozon:{'01':4},ym:{'01':5}});
});
test('FIT ЯМ не складывается повторно с AVAILABLE и FREEZE',async()=>{
 let call=0;const data=await collectYandexStock({apiKey:'test',campaignIds:[149301840]},{fetcher:async()=>Response.json({status:'OK',result:{warehouses:call++?[]:[{warehouseId:1,offers:[{offerId:'01',stocks:[{type:'FIT',count:5},{type:'AVAILABLE',count:3},{type:'FREEZE',count:2}]}]}]}})});
 assert.equal(data.items['01'],5);
});
test('ЯМ начинает снимок сразу при запуске в минуту закрытия',async()=>{
 let saved;
 const written=new Promise(resolve=>{saved=resolve;});
 const pool={async query(sql,params){
  if(sql.includes('key=$1'))return {rowCount:0};
  if(sql.includes("key='ymCfg'"))return {rows:[{value:{}}]};
  saved(Object.fromEntries([[params[0],JSON.parse(params[1])]]));
 }};
 const stop=startYandexStock(pool,{
  clock:()=>new Date('2026-12-02T20:59:57Z'),
  collector:async()=>({items:{'06264':0}}),
 });
 try{
  const snapshot=(await written)['directYmStock:2026-12-02'];
  assert.equal(snapshot.items['06264'],0);
  assert.equal(snapshot.capturedAt,'2026-12-02T20:59:57.000Z');
 }finally{stop();}
});
