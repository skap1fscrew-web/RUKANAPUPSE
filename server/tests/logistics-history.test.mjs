import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeLogistics,moneyCents} from '../logistics-history.mjs';
const money=amount=>({amount:String(amount),currency:'RUB'});
const service=(type_id,amount)=>({type_id,accrued:money(amount)});
const posting=(id,unit,services,sale='1000')=>({accrual_id:id,unit_number:unit,posting:{delivery_schema:'Fbs',products:[{sku:1,quantity:1,commission:sale==null?null:{sale_amount:money(sale)},delivery:{services}}]}});
test('Проверенный ноябрьский расчёт не меняется без возвратов',()=>{
 const rows=[posting(1,'a',[service(32,'-69'),service(29,'-6.21')]),posting(2,'b',[service(32,'-86'),service(17,'-10'),service(29,'-11.17'),service(46,'-50')])];
 const b=summarizeLogistics(rows,{'1':'05522'}).items['05522'];
 assert.equal(b.expenseCents,18238);assert.equal(b.units,2);assert.equal(b.average,91.19);
});
test('05532 21 октября: 201,45 / (2 продажи − 1 возврат), упаковка отдельно',()=>{
 const rows=[posting(1,'a',[service(32,'-104'),service(17,'-10'),service(29,'-8.35')]),posting(2,'b',[service(32,'-72'),service(29,'-7.10')]),posting(3,'returned',[],'-7500'),{accrual_id:4,unit_number:'packed',item_fees:{fees:[{sku:1,quantity:1,fees:[service(38,'-10'),service(39,'-20')]}]}}];
 const b=summarizeLogistics(rows,{'1':'05532'}).items['05532'];
 assert.equal(b.expenseCents,20145);assert.equal(b.units,1);assert.equal(b.soldUnits,2);assert.equal(b.returnedUnits,1);assert.equal(b.average,201.45);
});
test('Корректировка расхода не создаёт продажи',()=>{
 const b=summarizeLogistics([posting(1,'a',[service(32,'-100')]),posting(2,'a',[service(32,'20')],null)],{'1':'01'}).items['01'];
 assert.equal(b.expenseCents,8000);assert.equal(b.units,1);assert.equal(b.average,80);
});
test('Нет чистых продаж — среднее не определено',()=>{
 const b=summarizeLogistics([posting(1,'a',[service(59,'-100')],null)],{'1':'01'}).items['01'];assert.equal(b.average,null);
});
test('Повтор начисления отклоняется',()=>{const row=posting(1,'a',[service(32,'-100')]);assert.throws(()=>summarizeLogistics([row,row],{'1':'01'}),/DUPLICATE/);});
test('Денежные суммы складываются в копейках',()=>{assert.equal(moneyCents(money('-0.29')),-29);assert.throws(()=>moneyCents(money('1.001')),/AMOUNT/);});
