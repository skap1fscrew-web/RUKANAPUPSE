import test from 'node:test';
import assert from 'node:assert/strict';
import {directQuantities,collectYandexStock} from '../direct-stock.mjs';
test('Остатки берутся из WB, FBO Ozon и ЯМ без повторного FBS',()=>{
 const stock=directQuantities([{code:'01',wb:'10'}],{wb:{payload:{rows:[{nmId:10,quantity:3}]}},ozon:{payload:{products:[{offer_id:'01',stocks:{stocks:[{source:'fbo',sku:1,present:4},{source:'fbs',sku:2,present:99}]}}]}}},{items:{'01':5}});
 assert.deepEqual(stock,{wb:{'01':3},ozon:{'01':4},ym:{'01':5}});
});
test('FIT ЯМ не складывается повторно с AVAILABLE и FREEZE',async()=>{
 let call=0;const data=await collectYandexStock({apiKey:'test',campaignIds:[149301840]},{fetcher:async()=>Response.json({status:'OK',result:{warehouses:call++?[]:[{warehouseId:1,offers:[{offerId:'01',stocks:[{type:'FIT',count:5},{type:'AVAILABLE',count:3},{type:'FREEZE',count:2}]}]}]}})});
 assert.equal(data.items['01'],5);
});
