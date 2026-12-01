import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWbRatings} from '../rating-history.mjs';
test('Оценка и число отзывов читаются вместе, без подстановки нулей',()=>{
 assert.deepEqual(parseWbRatings({products:[{id:1,reviewRating:4.8,feedbacks:125},{id:2,reviewRating:4.5},{id:3,reviewRating:8,feedbacks:4}]}),{'1':{rating:4.8,count:125}});
});
test('Отсутствие отзывов отличается от отсутствия данных',()=>assert.deepEqual(parseWbRatings({data:{products:[{id:1,reviewRating:0,feedbacks:0}]}}),{'1':{rating:0,count:0}}));
