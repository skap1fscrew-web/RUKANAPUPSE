import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWbRatings,collectRatingDay} from '../rating-history.mjs';
test('Оценка и число отзывов читаются вместе, без подстановки нулей',()=>{
 assert.deepEqual(parseWbRatings({products:[{id:1,reviewRating:4.8,feedbacks:125},{id:2,reviewRating:4.5},{id:3,reviewRating:8,feedbacks:4}]}),{'1':{rating:4.8,count:125}});
});
test('Отсутствие отзывов отличается от отсутствия данных',()=>assert.deepEqual(parseWbRatings({data:{products:[{id:1,reviewRating:0,feedbacks:0}]}}),{'1':{rating:0,count:0}}));
test('Официальная оценка и общий счётчик привязываются по коду без заполненного WB артикула',async()=>{
 let saved;
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('select data'))return {rows:[{data:{code:'00001',wb:''}}]};
  if(sql.startsWith('select key'))return {rows:[{key:'wbAdKey',value:'test'}]};
  if(sql.startsWith('select value'))return {rows:[]};
  if(sql.startsWith('insert')){saved=JSON.parse(params[1]);return {rows:[]};}
  throw Error('Unexpected query');
 }};
 await collectRatingDay(pool,'droprise',{fetcher:async url=>{
  if(url.includes('sales-funnel'))return Response.json({data:{products:[{product:{nmId:42,vendorCode:'00001',productRating:9.9,feedbackRating:4.7}}]}});
  if(url.includes('/feedbacks?'))return Response.json({error:false,data:{countArchive:120,countUnanswered:5,feedbacks:[{productValuation:1}]}});
  throw Error('Unexpected request');
 }});
 assert.equal(saved.wb.items['00001'].rating,4.7);
 assert.equal(saved.wb.items['00001'].count,125);
 assert.equal(saved.wb.items['00001'].nmId,'42');
});
