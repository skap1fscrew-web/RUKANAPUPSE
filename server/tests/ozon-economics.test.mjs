import test from 'node:test';import assert from 'node:assert/strict';
import {ozonEconomics} from '../../src/lib/ozonEconomics.js';
const base={priceOz:'10000',cost:'1200',commissionOz:'47',sppOz:'40',drrOz:'5',ozLogisticsMode:'manual',logisticsManualOz:'200',taxRateOz:'8',brandPromotionOz:'1.5',starsOz:'0.9',packagingOz:'15'};
test('Базы процентов: эквайринг до СПП, налог после, бренд и звёздные товары до',()=>{
 const x=ozonEconomics(base);assert.equal(x.afterSpp,6000);assert.equal(x.expenses.acquiring,100);assert.equal(x.expenses.tax,480);assert.equal(x.expenses.brand,150);assert.equal(x.expenses.stars,90);assert.equal(x.total,7435);assert.equal(x.profit,2565);assert.ok(Math.abs(x.roi-213.75)<1e-8);assert.ok(Math.abs(x.margin-25.65)<1e-8);
});
test('Расчётная логистика: 100 ₽ и выкуп 80% => 150 ₽',()=>{
 const x=ozonEconomics({...base,ozLogisticsMode:'calc',logisticsOz:'100',buybackOz:'80'});assert.equal(x.logistics,150);assert.equal(x.expenses.advertising,500);
});
test('Прямой ввод полностью игнорирует логистику и выкуп, включая целевые цены',()=>{
 const a=ozonEconomics({...base,logisticsOz:'100',buybackOz:'80'}),b=ozonEconomics({...base,logisticsOz:'не число',buybackOz:'0'});
 for(const field of ['logistics','total','profit','roi','margin'])assert.equal(a[field],b[field]);
 for(const target of [.2,.35,.5,1.25])assert.equal(a.targetPrice(target),b.targetPrice(target));
});
test('Цена под рентабельность соответствует результату калькулятора',()=>{
 for(const r of [.2,.35,.5,.75,1,1.25]){const x=ozonEconomics(base),price=x.targetPrice(r),result=ozonEconomics({...base,priceOz:String(price)});assert.ok(Math.abs(result.roi-r*100)<1e-8);}
});
test('Незаполненная или некорректная логистика не становится бесплатной',()=>{
 for(const fields of [{ozLogisticsMode:'manual',logisticsManualOz:''},{ozLogisticsMode:'calc',logisticsOz:'100',buybackOz:'0'},{ozLogisticsMode:'calc',logisticsOz:'100',buybackOz:'101'}])assert.ok(Number.isNaN(ozonEconomics({...base,...fields}).total));
});
test('При недопустимой суммарной доле расходов целевая цена не предлагается',()=>assert.ok(Number.isNaN(ozonEconomics({...base,commissionOz:'90',drrOz:'50'}).targetPrice(.35))));
