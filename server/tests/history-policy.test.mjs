import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeMetricSetting,historyCutoff} from '../history-policy.mjs';
test('Семидневная граница корректна при переходе месяца',()=>assert.equal(historyCutoff('2026-12-01'),'2026-11-24'));
test('Старые дни фиксируются, недавние обновляются, новые даты дополняются',()=>{
 const old={dailyProducts:{'2026-11-20':{'01':100},'2026-11-30':{'01':200}},ad:{},bySku:{}};
 const next={dailyProducts:{'2026-11-20':{'01':1},'2026-11-30':{'01':250},'2026-12-01':{'01':300}},ad:{},bySku:{},errors:[],partial:false};
 const result=mergeMetricSetting('ozAd',old,next,'2026-12-01');
 assert.deepEqual(result.dailyProducts,{'2026-11-20':{'01':100},'2026-11-30':{'01':250},'2026-12-01':{'01':300}});
});
test('Неполная реклама и ошибка не стирают успешную детализацию',()=>{
 const old={dailyProducts:{'2026-11-30':{'01':200}},ad:{'2026-11-30':200},bySku:{}};
 assert.deepEqual(mergeMetricSetting('ozAd',old,{dailyProducts:{},ad:{},bySku:{},partial:true,errors:['429']},'2026-12-01').dailyProducts,old.dailyProducts);
});
test('Успешный нулевой день отменённых заказов заменяет недавние значения',()=>{
 const old={dailyProducts:{'2026-11-30':{'01':{orders:1,orderSum:100}}}};
 assert.deepEqual(mergeMetricSetting('ozSum',old,{ordersComplete:true,dailyProducts:{'2026-11-30':{}}},'2026-12-01').dailyProducts['2026-11-30'],{});
});
test('WB сохраняет зафиксированные ячейки при широком ответе источника',()=>{
 assert.deepEqual(mergeMetricSetting('wbOrders',{'01:2026-11-20':5,'01:2026-11-30':2},{'01:2026-11-20':0,'01:2026-11-30':3},'2026-12-01'),{'01:2026-11-20':5,'01:2026-11-30':3});
});

test('Готовая детализация SKU доступна при предупреждении о другом типе кампаний',()=>{
 const result=mergeMetricSetting('ozAd',{dailyProducts:{}},{partial:true,errors:['1 кампаний другого типа'],dailyProducts:{'2026-11-30':{'01':123}},dayMeta:{'2026-11-30':{complete:true}}},'2026-12-01');
 assert.deepEqual(result.dailyProducts['2026-11-30'],{'01':123});
});

test('Товарная рекламная статистика сохраняет старые дни и принимает полные новые при предупреждении',()=>{
 const old={funnel:{'2026-11-20':{'01':{views:100}}}};
 const next={partial:true,errors:['1 кампаний другого типа'],funnel:{'2026-11-20':{'01':{views:1}},'2026-11-30':{'01':{views:200}}},funnelMeta:{'2026-11-20':{complete:true},'2026-11-30':{complete:true}}};
 assert.deepEqual(mergeMetricSetting('ozAd',old,next,'2026-12-01').funnel,{'2026-11-20':{'01':{views:100}},'2026-11-30':{'01':{views:200}}});
});
