import test from 'node:test';import assert from 'node:assert/strict';
import {collectPrices,priceHistoryView} from '../price-history.mjs';
test('Цены читаются до конца по курсору, используется total_items',async()=>{
 const requests=[];
 const result=await collectPrices({clientId:1,apiKey:'test'},{fetcher:async(url,options)=>{const body=JSON.parse(options.body);requests.push(body);return Response.json(body.cursor?{items:[],total_items:1}:{items:[{product_id:1,offer_id:'01',price:{price:100}}],cursor:'next',total_items:1});}});
 assert.equal(result.items.length,1);assert.equal(requests[1].cursor,'next');
});
test('Неполный ответ не записывается как полный снимок',async()=>{
 await assert.rejects(collectPrices({clientId:1,apiKey:'test'},{fetcher:async()=>Response.json({items:[],total_items:1})}),/INCOMPLETE/);
});
test('Цена Ozon учитывает акции продавца и сохраняет детализацию по артикулам',()=>{
 const days=priceHistoryView([{snapshot_day:'2026-11-30',captured_at:'2026-11-30T20:59:00Z',payload:{items:[{offer_id:'01_M',price:{currency_code:'RUB',price:300,marketing_seller_price:200}},{offer_id:'01_L',price:{currency_code:'RUB',price:250,marketing_seller_price:0}}]}}]);
 assert.deepEqual(days['2026-11-30'].items['01'],{min:200,max:250,details:[
  {value:200,variants:['01_M']},{value:250,variants:['01_L']},
 ]});assert.equal(days['2026-11-29'],undefined);
});
test('WB использует discountedPrice до СПП и сохраняет диапазон размеров',()=>{
 const days=priceHistoryView([{snapshot_day:'2026-11-30',captured_at:'2026-11-30T20:59:00Z',payload:{items:[{nmID:123,currencyIsoCode4217:'RUB',sizes:[{price:300,discountedPrice:200,clubDiscountedPrice:180,techSizeName:'M'},{price:350,discountedPrice:250,sizeID:456},{discountedPrice:250}]}]}}],'wb');
 assert.deepEqual(days['2026-11-30'].items['123'],{min:200,max:250,details:[
  {value:200,variants:['Размер M']},{value:250,variants:['ID размера 456']},
 ]});
});
test('Дневной снимок сохраняет комиссию FBO вместе с ценой для прогноза ROI',async()=>{
 const data=await collectPrices({clientId:1,apiKey:'test'},{fetcher:async()=>Response.json({items:[{product_id:1,offer_id:'01',price:{price:100},commissions:{sales_percent_fbo:47,sales_percent_fbs:48}}]})});
 assert.equal(data.items[0].commissions.sales_percent_fbo,47);
});
