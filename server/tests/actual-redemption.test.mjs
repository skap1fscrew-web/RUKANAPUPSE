import test from 'node:test';
import assert from 'node:assert/strict';
import {actualRedemption,rate,summarize} from '../actual-redemption.mjs';
const a='2026-12-16',b='2026-12-17';
const event=(id,reason,quantity,type='Cancellation')=>({id,type,return_reason_name:reason,product:{offer_id:'06282_S',quantity},logistic:{return_date:'2026-12-15T21:05:00Z'}});
const data=(returns,sales={[a]:{'06282':16},[b]:{'06282':1}})=>actualRedemption(sales,{from:a,to:b,returns},a,b);
test('Решения за московский день, без дублей, отмен и неявок',()=>{
 const refusal=event(1,'Покупатель отказался при вручении: товар не подошел',16);
 const r=data([refusal,refusal,event(2,'Покупатель не забрал заказ',6),event(3,'Покупатель отменил заказ',4)]);
 assert.equal(r.days[a].items['06282'].percent,50);
 assert.equal(r.total.percent,1700/33);
});
test('Возврат вычитается один раз, итог по товарам взвешен',()=>{
 const r=data([event(1,'Покупатель отказался при вручении',16,'PartialReturn'),event(2,'Передумал',2,'ClientReturn')],{[a]:{'06282':16},[b]:{'06281':8}});
 assert.equal(summarize(r.days,new Set(['06282'])).percent,43.75);
 assert.equal(r.total.percent,55);
});
test('Нет данных, неясный отказ, нет решений и отрицательные чистые продажи',()=>{
 assert.equal(data([],{[a]:{}}).total,null);
 assert.equal(data([event(1,'?',1)]).total.percent,null);
 assert.equal(rate({sold:0,refused:0,returned:0}).percent,null);
 assert.equal(rate({sold:0,refused:5,returned:0}).percent,0);
 assert.equal(rate({sold:1,refused:2,returned:2}).percent,null);
});
