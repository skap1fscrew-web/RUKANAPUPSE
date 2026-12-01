import test from 'node:test';
import assert from 'node:assert/strict';
import {valueLayers} from '../inventory-cost.mjs';
test('Остаток покрывается последней и предпоследней приёмкой',()=>{
 const x=valueLayers(70,[{quantity:50,price:1100},{quantity:50,price:1000}]);assert.equal(x.average,75000/70);assert.deepEqual(x.layers.map(x=>x.quantity),[50,20]);
});
test('Неполное покрытие не выдаёт среднюю себестоимость',()=>{const x=valueLayers(70,[{quantity:50,price:1100}]);assert.equal(x.missing,20);assert.equal(x.average,undefined);});
test('Нерублёвая партия не превращается в нулевую стоимость',()=>assert.equal(valueLayers(1,[{quantity:1,price:NaN}]).average,undefined));
