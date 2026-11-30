import test from 'node:test';import assert from 'node:assert/strict';
import {fetchOzonCommission} from '../ozon-tariff.mjs';
test('Калькулятор получает FBO, не FBS',async()=>{
 const result=await fetchOzonCommission({clientId:'1',apiKey:'test'},['05532'],{fetcher:async(url,request)=>{
  assert.deepEqual(JSON.parse(request.body).filter.offer_id,['05532']);
  return Response.json({items:[{offer_id:'05532',commissions:{sales_percent_fbo:47,sales_percent_fbs:49}}]});
 }});
 assert.equal(result.percent,47);assert.equal(result.scheme,'FBO');
});
test('Разные тарифы размеров не усредняются автоматически',async()=>{
 const result=await fetchOzonCommission({clientId:'1',apiKey:'test'},['01_S','01_M'],{fetcher:async()=>Response.json({items:[{offer_id:'01_S',commissions:{sales_percent_fbo:40}},{offer_id:'01_M',commissions:{sales_percent_fbo:45}}]})});
 assert.equal(result.percent,null);assert.deepEqual(result.rates,[40,45]);
});
test('Отсутствующий тариф не становится нулём',async()=>{
 await assert.rejects(fetchOzonCommission({clientId:'1',apiKey:'test'},['01'],{fetcher:async()=>Response.json({items:[{offer_id:'01',commissions:{}}]})}),/INVALID/);
});
