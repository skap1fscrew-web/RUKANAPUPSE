import test from 'node:test';import assert from 'node:assert/strict';import {fetchYandexCommission} from '../yandex-tariff.mjs';
test('Комиссия ЯМ берётся из относительного тарифа FEE',async()=>{
 const replies=[Response.json({status:'OK',result:{offerMappings:[{offer:{offerId:'05532',weightDimensions:{length:10,width:5,height:2,weight:.2}},mapping:{marketCategoryId:90555}}]}}),Response.json({status:'OK',result:{offers:[{tariffs:[{type:'FEE',amount:450,parameters:[{name:'value',value:'45.00'},{name:'valueType',value:'relative'}]}]}]}})];
 const result=await fetchYandexCommission({apiKey:'x',businessId:1,campaignId:2},'05532',1000,{fetcher:async()=>replies.shift()});assert.equal(result.percent,45);assert.equal(result.amount,450);
});
