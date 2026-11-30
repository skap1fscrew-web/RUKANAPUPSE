import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeLogistics,moneyCents} from '../logistics-history.mjs';
const money=amount=>({amount:String(amount),currency:'RUB'});
const service=(type_id,amount)=>({type_id,accrued:money(amount)});
const posting=(id,unit,services)=>({accrual_id:id,unit_number:unit,posting:{delivery_schema:'Fbs',products:[{sku:1,quantity:1,delivery:{services}}]}});
test('Проверенный расчёт: все услуги доставки, без хранения и продвижения',()=>{
 const rows=[posting(1,'a',[service(32,'-69'),service(29,'-6.21')]),posting(2,'b',[service(32,'-86'),service(17,'-10'),service(29,'-11.17'),service(46,'-50')]),{accrual_id:3,unit_number:'b',item_fees:{fees:[{sku:1,quantity:1,fees:[service(3,'-105'),service(1,'-64')]}]}}];
 const b=summarizeLogistics(rows,{'1':'05522'}).items['05522'];
 assert.equal(b.expenseCents,18238);assert.equal(b.units,2);assert.equal(b.average,91.19);
});
test('Корректировка уменьшает расход и не удваивает количество',()=>{
 const b=summarizeLogistics([posting(1,'a',[service(32,'-100')]),posting(2,'a',[service(32,'20')])],{'1':'01'}).items['01'];
 assert.equal(b.expenseCents,8000);assert.equal(b.units,1);assert.equal(b.average,80);
});
test('Повтор начисления отклоняется, неизвестный SKU не присваивается товару',()=>{
 const row=posting(1,'a',[service(32,'-100')]);
 assert.throws(()=>summarizeLogistics([row,row],{'1':'01'}),/DUPLICATE/);
 assert.deepEqual(summarizeLogistics([row],{}).unmappedSkus,['1']);
});
test('Денежные суммы складываются в копейках',()=>{assert.equal(moneyCents(money('-0.29')),-29);assert.throws(()=>moneyCents(money('1.001')),/AMOUNT/);});
