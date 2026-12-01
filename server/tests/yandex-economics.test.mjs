import test from 'node:test';import assert from 'node:assert/strict';
import {yandexEconomics} from '../../src/lib/yandexEconomics.js';
const base={priceYm:'10000',cost:'1200',commissionYm:'20',sppYm:'10',drrYm:'5',acquiringYm:'1.6',taxRateYm:'8',lastMileYm:'70',buybackYm:'80',ymLogisticsMode:'calc'};
test('ЯМ: логистика 5% плюс последняя миля с учётом выкупа',()=>{const x=yandexEconomics(base);assert.equal(x.baseLogistics,500);assert.equal(x.logistics,855);assert.equal(x.expenses.acquiring,160);assert.equal(x.expenses.tax,720);assert.equal(x.profit,4565);});
test('ЯМ: ручная итоговая логистика не зависит от выкупа',()=>{const a=yandexEconomics({...base,ymLogisticsMode:'manual',logisticsManualYm:'321'}),b=yandexEconomics({...base,ymLogisticsMode:'manual',logisticsManualYm:'321',buybackYm:'0',lastMileYm:''});assert.equal(a.logistics,321);assert.equal(b.logistics,321);assert.equal(a.total,b.total);});
test('ЯМ: логистика ограничена 1000 рублями',()=>assert.equal(yandexEconomics({...base,priceYm:'50000'}).baseLogistics,1000));
test('ЯМ: целевая цена даёт нужную рентабельность',()=>{for(const r of [.2,.35,.5]){const x=yandexEconomics(base),price=x.targetPrice(r),result=yandexEconomics({...base,priceYm:String(price)});assert.ok(Math.abs(result.roi-r*100)<1e-5);}});
