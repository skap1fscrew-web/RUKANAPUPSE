import test from 'node:test';
import assert from 'node:assert/strict';
import {advertisingTick,reportRows} from '../ozon-ad-history.mjs';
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
