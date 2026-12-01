import test from 'node:test';import assert from 'node:assert/strict';
import {redemptionForecast,shiftDay} from '../redemption-history.mjs';
const finance=()=>Array.from({length:8},(_,i)=>({accrual_day:shiftDay('2026-11-23',i),payload:{accruals:i===0?[{unit_number:'a',posting:{products:[{sku:1,quantity:8,commission:{sale_amount:{amount:'1000'}}}]}}]:i===7?[{unit_number:'today',posting:{products:[{sku:1,quantity:100,commission:{sale_amount:{amount:'1000'}}}]}}]:[]}}));
const returns={from:'2026-11-01',to:'2026-11-30',returns:[{id:1,type:'Cancellation',product:{offer_id:'01',quantity:2},logistic:{return_date:'2026-11-25T12:00:00Z'}}]};
test('Прогноз использует 7 предыдущих дней, текущий день исключён',()=>{
 const d=redemptionForecast(finance(),returns,{'1':'01'},'2026-11-30','2026-11-30',7)['2026-11-30'];
 assert.equal(d.from,'2026-11-23');assert.equal(d.to,'2026-11-29');assert.deepEqual(d.items['01'],{sales:8,returns:2,percent:80});
});
test('Неполное окно не превращается в 100% выкупа',()=>{
 assert.deepEqual(redemptionForecast(finance().slice(1),returns,{'1':'01'},'2026-11-30','2026-11-30',7),{});
});
test('Нет решений — нет коэффициента',()=>{
 const rows=finance().map(x=>({...x,payload:{accruals:[]}}));
 assert.deepEqual(redemptionForecast(rows,{...returns,returns:[]},{'1':'01'},'2026-11-30','2026-11-30',7)['2026-11-30'].items,{});
});
test('Повтор возврата отклоняется',()=>{
 assert.throws(()=>redemptionForecast(finance(),{...returns,returns:[...returns.returns,...returns.returns]},{'1':'01'},'2026-11-30','2026-11-30',7),/DUPLICATE/);
});
test('Будущие даты не заполняются даже при полном историческом окне',()=>{
 const days=redemptionForecast(finance(),returns,{'1':'01'},'2026-11-30','2026-12-01',7,'2026-11-30');
 assert.ok(days['2026-11-30']);assert.equal(days['2026-12-01'],undefined);
});
