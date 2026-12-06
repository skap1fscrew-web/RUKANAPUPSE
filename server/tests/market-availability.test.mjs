import test from 'node:test';
import assert from 'node:assert/strict';
import {ozonAvailability,aggregateAvailability,collectOzonAvailability,collectWbAvailability} from '../market-availability.mjs';
const selling={is_archived:false,statuses:{is_created:true,status_name:'Продаётся',moderate_status:'approved'},visibility_details:{has_price:true,has_stock:true},stocks:{stocks:[{source:'fbo',present:2,reserved:0}]}};
test('Ozon: продажа без заказов, архив, отсутствие остатков и неподтверждённый статус',()=>{
 assert.equal(ozonAvailability(selling).state,'sale');
 assert.equal(ozonAvailability({...selling,is_archived:true}).state,'off');
 assert.equal(ozonAvailability({...selling,stocks:{stocks:[{source:'fbs',present:2,reserved:2}]}}).state,'off');
 assert.equal(ozonAvailability({...selling,statuses:{}}).state,'unknown');
});
test('Для модели достаточно одного доступного размера; неизвестный размер не превращается в отсутствие',()=>{
 assert.equal(aggregateAvailability([{state:'off'},{state:'sale'}]).state,'sale');
 assert.equal(aggregateAvailability([{state:'off'},{state:'unknown'}]).state,'unknown');
});
test('Неполный каталог Ozon не считается подтверждением отсутствия товаров',async()=>{
 await assert.rejects(collectOzonAvailability({clientId:'1',apiKey:'test'},[{code:'01'}],{pause:async()=>{},fetcher:async()=>Response.json({result:{total:2,items:[{product_id:1}],last_id:''}})}),/CATALOGUE_CURSOR/);
});
test('WB: сопоставление по коду без nmID, FBS по chrtId, неизвестный остаток отдельно',async()=>{
 const paths=[];
 const fetcher=async(url,options)=>{paths.push(url);if(url.includes('cards/list'))return Response.json({cards:[{nmID:10,vendorCode:'01',sizes:[{chrtID:11}]},{nmID:20,vendorCode:'02',sizes:[{chrtID:22}]}],cursor:{total:2}});if(url.endsWith('/warehouses'))return Response.json([{id:7,deliveryType:1}]);assert.deepEqual(JSON.parse(options.body),{chrtIds:[11,22]});return Response.json({stocks:[{chrtId:11,amount:1},{chrtId:22,amount:0}]});};
 const result=await collectWbAvailability(['test'],[{code:'01'},{code:'02'},{code:'03'}],null,{fetcher,pause:async()=>{}});
 assert.equal(result.items['01'].state,'sale');assert.equal(result.items['02'].state,'unknown');assert.equal(result.items['03'].state,'off');assert.equal(paths.length,3);
});
test('WB: полный нулевой остаток отличается от ошибки FBS',async()=>{
 const base=async url=>url.includes('cards/list')?Response.json({cards:[{nmID:10,vendorCode:'01',sizes:[]}],cursor:{total:1}}):Response.json([]);
 const snapshot={captured_at:new Date().toISOString(),payload:{rows:[]}};
 const ok=await collectWbAvailability(['test'],[{code:'01'}],snapshot,{fetcher:base,pause:async()=>{}});assert.equal(ok.items['01'].state,'off');
 const fail=await collectWbAvailability(['test'],[{code:'01'}],snapshot,{fetcher:async(...args)=>args[0].endsWith('/warehouses')?new Response('',{status:403}):base(...args),pause:async()=>{}});assert.equal(fail.items['01'].state,'unknown');
});
test('Полный каталог Ozon обнаруживает товар, которого ещё нет в сервисе',async()=>{
 const r=await collectOzonAvailability({clientId:'1',apiKey:'test'},[],{pause:async()=>{},fetcher:async url=>url.endsWith('/v3/product/list')?Response.json({result:{total_items:1,items:[{product_id:10}]}}):Response.json({items:[{...selling,id:10,offer_id:'00001_XL',name:'Название',primary_image:['https://example.com/a.jpg']}]})});
 assert.equal(r.items['00001'].state,'sale');assert.equal(r.discovered[0].name,'Название');assert.equal(r.discovered[0].image,'https://example.com/a.jpg');
});
test('WB обнаруживает новые карточки и не использует просроченный положительный снимок',async()=>{
 const fetcher=async url=>url.includes('seller-info')?Response.json({name:'ИП Капитин Сергей'}):url.includes('cards/list')?Response.json({cards:[{nmID:10,vendorCode:'00001_M',title:'Название WB',photos:[{big:'https://example.com/wb.jpg'}],sizes:[]}],cursor:{total:1}}):Response.json([]);
 const old={captured_at:'2020-01-01',payload:{rows:[{nmId:10,quantity:10}]}},fresh={...old,captured_at:new Date().toISOString()};
 const a=await collectWbAvailability(['test'],[],old,{fetcher,pause:async()=>{},project:'droprise'});assert.equal(a.discovered[0].state,'unknown');
 const b=await collectWbAvailability(['test'],[],fresh,{fetcher,pause:async()=>{},project:'droprise'});assert.equal(b.discovered[0].state,'sale');assert.equal(b.items['00001'].state,'sale');assert.equal(b.discovered[0].wb,'10');
 await assert.rejects(collectWbAvailability(['test'],[],fresh,{fetcher,pause:async()=>{},project:'melori'}),/WB_ACCOUNT_MISMATCH/);
});
