import{test}from'node:test';import assert from'node:assert/strict';import{financeDays,advertisingDays,collectWbFinance,collectWbForecast}from'../wb-rnp.mjs';
test('WB логистика: обе стороны доставки, одна единица, без хранения и задвоения rrdId',()=>{const row={rrdId:1,rrDate:'2026-12-01',currency:'RUB',nmId:10,srid:'a',deliveryAmount:1,returnAmount:0,deliveryService:'100'};const days=financeDays([row,row,{...row,rrdId:2,deliveryAmount:0,returnAmount:1,deliveryService:'50'},{...row,rrdId:3,srid:'b',deliveryService:'100'},{...row,rrdId:4,deliveryAmount:0,deliveryService:'0',paidStorage:'900'}]);assert.equal(days['2026-12-01'].items[10].units,2);assert.equal(days['2026-12-01'].items[10].average,125);});
test('WB финансы: выгрузка завершается только после 204 и учитывает курсор',async()=>{let calls=0;const days=await collectWbFinance('test','2026-12-01','2026-12-01',{wait:async()=>{},fetcher:async(url,options)=>{const body=JSON.parse(options.body);calls++;if(calls===1){assert.equal(body.rrdId,0);return Response.json([{rrdId:3,rrDate:'2026-12-01',currency:'RUB',nmId:10,srid:'x',deliveryAmount:1,deliveryService:'100'}]);}assert.equal(body.rrdId,3);return new Response(null,{status:204});}});assert.equal(calls,2);assert.equal(days['2026-12-01'].items[10].average,100);});
test('WB реклама: показы и клики суммируются по кампаниям и приложениям; неполные метрики не нули',()=>{const one={days:[{date:'2026-12-01',apps:[{nms:[{nmId:10,views:100,clicks:20,sum:12.34}]}]}]};const result=advertisingDays([one,one],['2026-12-01','2026-12-02']);assert.equal(result['2026-12-01'].items[10].views,200);assert.equal(result['2026-12-01'].items[10].clicks,40);assert.equal(result['2026-12-01'].items[10].spendCents,2468);assert.equal(result['2026-12-01'].spendComplete,true);assert.deepEqual(result['2026-12-02'].items,{});assert.throws(()=>advertisingDays([{days:[{date:'2026-12-01',apps:[{nms:[{nmId:10}]}]}]}],['2026-12-01']));});
test('WB прогноз: без решений не появляется выдуманный нулевой выкуп',async()=>{const result=await collectWbForecast('test',[10],'2026-11-25','2026-12-01',{fetcher:async()=>Response.json({data:{products:[{product:{nmId:10},statistic:{selected:{buyoutCount:0,cancelCount:0}}}]}})});assert.equal(result.items[10].percent,null);});
test('WB реклама: созданные и отменённые кампании не запрашиваются; null означает отсутствие активности поддерживаемой кампании',async()=>{const {collectWbAdvertising}=await import('../wb-rnp.mjs');let calls=0;const result=await collectWbAdvertising('test','2026-12-01','2026-12-01',{fetcher:async url=>{calls++;if(String(url).includes('promotion/count'))return Response.json({adverts:[{status:4,advert_list:[{advertId:1}]},{status:8,advert_list:[{advertId:2}]},{status:9,advert_list:[{advertId:3}]}]});assert.equal(new URL(url).searchParams.get('ids'),'3');return Response.json(null);}});assert.equal(calls,2);assert.equal(result['2026-12-01'].complete,true);assert.deepEqual(result['2026-12-01'].items,{});});

test('WB реклама: null в метрике не превращается в подтверждённый ноль',()=>{assert.throws(()=>advertisingDays([{days:[{date:'2026-12-01',apps:[{nms:[{nmId:10,views:null,clicks:1}]}]}]}],['2026-12-01']),/WB_AD_METRICS/);});

test('WB реклама: отсутствие расхода не считается нулевым расходом',()=>{const r=advertisingDays([{days:[{date:'2026-12-01',apps:[{nms:[{nmId:10,views:2,clicks:1}]}]}]}],['2026-12-01']);assert.equal(r['2026-12-01'].spendComplete,false);assert.equal(r['2026-12-01'].complete,true);});
import {mergeClosedWbAds} from '../wb-rnp.mjs';
test('WB · закрытые показы дополняются только расходами тех же карточек и тех же кликов',()=>{
 const old={complete:true,items:{42:{views:100,clicks:20,carts:2}}};
 const fresh={complete:true,spendComplete:true,items:{42:{views:100,clicks:20,carts:1,spendCents:563}}};
 const next=mergeClosedWbAds(old,fresh);
 assert.equal(next.spendComplete,true);
 assert.equal(next.items[42].carts,2);
 assert.equal(next.items[42].spendCents,563);
 fresh.items[42].spendCents=0;
 assert.equal(mergeClosedWbAds(next,fresh).items[42].spendCents,563);
 fresh.items[42].clicks=19;
 assert.equal(mergeClosedWbAds(old,fresh).spendComplete,undefined);
 assert.equal(mergeClosedWbAds(old,{...fresh,items:{}}).spendComplete,undefined);
});
