import test from 'node:test';
import assert from 'node:assert/strict';
import {advertisingTick,reportRows,reportFunnel} from '../ozon-ad-history.mjs';
test('Пустой или незнакомый отчёт не превращается в нулевой расход',()=>assert.throws(()=>reportRows({message:'not ready'}),/AD_EMPTY_REPORT/));
test('Расходы складываются по SKU и дню с десятичной запятой',()=>assert.deepEqual(reportRows({one:{report:{rows:[{date:'30.11.2026',sku:1,moneySpent:'1 234,50'},{date:'30.11.2026',sku:1,moneySpent:'5,50'}]}}}),{'2026-11-30':{'1':1240}}));
test('UUID сохраняется; незавершённый отчёт проверяется без повторного создания',async()=>{
 const values=new Map([['ozCfg',{perfId:'id',perfSecret:'secret'}],['ozAdSync',{phase:'create',nextAt:0,reportIndex:0,tasks:[{from:'2026-11-24',to:'2026-12-01',campaigns:['1']}]}]]);
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('select value'))return {rows:values.has(params[0])?[{value:structuredClone(values.get(params[0]))}]:[]};
  if(sql.startsWith('insert')){values.set(params[0],JSON.parse(params[1]));return {rows:[]};}
  throw Error('Unexpected query');
 }};
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url)=>{calls.push(url);return Response.json(url.endsWith('/token')?{access_token:'test',expires_in:1800}:url.endsWith('/statistics/json')?{UUID:'persisted-uuid'}:{state:'IN_PROGRESS'});};
 try{
  await advertisingTick(pool,'droprise');assert.equal(values.get('ozAdSync').uuid,'persisted-uuid');assert.equal(values.get('ozAdSync').phase,'poll');
  await advertisingTick(pool,'droprise');assert.equal(calls.length,2);
  values.get('ozAdSync').nextAt=0;await advertisingTick(pool,'droprise');
  assert.equal(calls.filter(x=>x.endsWith('/statistics/json')).length,1);assert.equal(calls.at(-1),'https://api-performance.ozon.ru/api/client/statistics/persisted-uuid');assert.equal(values.get('ozAdSync').uuid,'persisted-uuid');
 }finally{globalThis.fetch=original;}
});

test('Показы, клики и заказы складываются по SKU; готовый CTR отчёта не усредняется',()=>{
 const report={one:{report:{rows:[{date:'01.12.2026',sku:1,views:'1000',clicks:'10',orders:'2',ordersMoney:'200',ctr:'1'}]}},two:{report:{rows:[{date:'01.12.2026',sku:1,views:'100',clicks:'50',ordersMoney:'0,00',ctr:'50'}]}}};
 assert.deepEqual(reportFunnel(report),{'2026-12-01':{'1':{views:1100,clicks:60,orders:2}}});
});
test('Отсутствие показов или количества при ненулевой выручке не превращается в ноль',()=>{
 assert.throws(()=>reportFunnel({one:{report:{rows:[{date:'01.12.2026',sku:1,clicks:'0',ordersMoney:'0'}]}}}),/INVALID/);
 assert.throws(()=>reportFunnel({one:{report:{rows:[{date:'01.12.2026',sku:1,views:'10',clicks:'2',ordersMoney:'100'}]}}}),/INVALID/);
});
test('Ошибка новой статистики не добавляет расходы повторно при повторе отчёта',async()=>{
 const state={phase:'download',nextAt:0,reportIndex:0,tasks:[{campaigns:['1']}],uuid:'ready',funnelVersion:1,funnelBySku:{},bySku:{}};
 const values=new Map([['ozCfg',{perfId:'id2',perfSecret:'secret'}],['ozAdSync',state]]);
 const pool={query:async(sql,params)=>{if(sql.startsWith('select value'))return {rows:[{value:structuredClone(values.get(params[0]))}]};if(sql.startsWith('insert')){values.set(params[0],JSON.parse(params[1]));return {rows:[]};}throw Error(sql);}};
 const original=globalThis.fetch;globalThis.fetch=async url=>Response.json(url.endsWith('/token')?{access_token:'test',expires_in:1800}:{'1':{report:{rows:[{date:'01.12.2026',sku:1,moneySpent:'100',clicks:'0',ordersMoney:'0'}]}}});
 try{await advertisingTick(pool,'melori');assert.deepEqual(values.get('ozAdSync').bySku,{});assert.equal(values.get('ozAdSync').reportIndex,0);assert.equal(values.get('ozAdSync').error,'AD_INVALID_FUNNEL');}finally{globalThis.fetch=original;}
});

test('Начальная загрузка использует готовый отчёт и добавляет кампанию без расходов, не меняя рекламу',async()=>{
 const values=new Map([['ozCfg',{perfId:'id3',perfSecret:'test'}],['ozAd',{dailyProducts:{'2026-11-30':{'01':123}},ad:{'2026-11-30':123}}],['ozAdDay:2026-11-30',{items:{'01':123},complete:true}],['ozAdSync',{phase:'campaigns',reportIndex:0,nextAt:0,completedAt:Date.now(),today:'2026-12-01',segments:[{from:'2026-11-30',to:'2026-11-30'}],tasks:[{from:'2026-11-30',to:'2026-11-30',campaigns:['1']}],dailyRows:[{id:'1',date:'2026-11-30',moneySpent:'123',views:'100'},{id:'2',date:'2026-11-30',moneySpent:'0',views:'50'}]}]]);
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('select value'))return {rows:values.has(params[0])?[{value:structuredClone(values.get(params[0]))}]:[]};
  if(sql.includes("->>'phase'='done'"))return {rows:[{value:{...structuredClone(values.get('ozAdSync')),phase:'done'}}]};
  if(sql.includes('app_private.audit'))return {rows:[{meta:{uuid:'cached-report',task:{from:'2026-11-30',to:'2026-11-30',campaigns:['1']}}}]};
  if(sql.includes('stock_snapshots'))return {rows:[{payload:{products:[{offer_id:'01',sku:11}]}}]};
  if(sql.startsWith('insert')){values.set(params[0],JSON.parse(params[1]));return {rows:[]};}throw Error(sql);
 }};
 const calls=[],original=globalThis.fetch;globalThis.fetch=async(url)=>{calls.push(url);if(url.endsWith('/token'))return Response.json({access_token:'test',expires_in:1800});if(url.endsWith('/campaign'))return Response.json({list:[{id:1,advObjectType:'SKU'},{id:2,advObjectType:'SKU'}]});if(url.endsWith('/statistics/json'))return Response.json({UUID:'new-report'});if(url.includes('/report?')){const old=url.includes('cached-report'),id=old?'1':'2';return Response.json({[id]:{report:{rows:[{date:'30.11.2026',sku:11,views:old?'100':'50',clicks:old?'10':'5',orders:old?'2':'0',ordersMoney:old?'200':'0'}]}}});}return Response.json({state:'OK'});};
 try{
  for(let i=0;i<5;i++){values.get('ozAdSync').nextAt=0;await advertisingTick(pool,'droprise');}
  assert.deepEqual(values.get('ozAd').funnel['2026-11-30']['01'],{views:150,clicks:15,orders:2});
  assert.equal(values.get('ozAd').dailyProducts['2026-11-30']['01'],123);
  assert.equal(calls.filter(x=>x.endsWith('/statistics/json')).length,1);
  assert.ok(calls.some(x=>x.includes('UUID=cached-report')));
 }finally{globalThis.fetch=original;}
});

test('Явный нулевой итог готового отчёта отличается от пустого ответа API',()=>{
 const report={'1':{report:{rows:[],totals:{views:'0',clicks:'0',ordersMoney:'0,00',moneySpent:'0,00'}}}};
 assert.deepEqual(reportFunnel(report),{});assert.deepEqual(reportRows(report),{});
 assert.throws(()=>reportFunnel({'1':{report:{rows:[],totals:{}}}}),/EMPTY/);
});


test('Пропуски нулевых показов и кликов допускаются только при совпадении итогов кампании',()=>{
 const campaign={report:{rows:[
  {date:'27.11.2026',sku:3900438869,views:'9639',clicks:'800',orders:'13',ordersMoney:'69550'},
  {date:'29.11.2026',sku:3900438869,orders:'1',ordersMoney:'5350'},
 ],totals:{views:'9639',clicks:'800',orders:'14'}}};
 assert.deepEqual(reportFunnel({one:campaign})['2026-11-29']['3900438869'],{views:0,clicks:0,orders:1});
 campaign.report.totals.views='9640';assert.throws(()=>reportFunnel({one:campaign}),/INVALID/);
 campaign.report.totals.views='9639';campaign.report.totals.clicks='801';assert.throws(()=>reportFunnel({one:campaign}),/INVALID/);
});


test('Нулевые счётчики без итогов подтверждаются дневной статистикой той же кампании и периода',()=>{
 const report={'43876832':{report:{rows:[{date:'02.11.2026',sku:5670580206,orders:'1',ordersMoney:'7500,00'}],totals:{orders:'1'}}}};
 const context={from:'2026-11-01',to:'2026-11-30',dailyRows:[{id:'43876832',date:'2026-11-02',views:'0',clicks:'0'}]};
 assert.deepEqual(reportFunnel(report,context)['2026-11-02']['5670580206'],{views:0,clicks:0,orders:1});
 assert.throws(()=>reportFunnel(report),/INVALID/);
 for(const row of [{id:'other',date:'2026-11-02',views:0,clicks:0},{id:'43876832',date:'2026-10-31',views:0,clicks:0},{id:'43876832',date:'2026-11-02',views:1,clicks:0}])assert.throws(()=>reportFunnel(report,{...context,dailyRows:[row]}),/INVALID/);
});
