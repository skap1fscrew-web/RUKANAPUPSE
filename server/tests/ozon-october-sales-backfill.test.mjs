import {test} from 'node:test';
import assert from 'node:assert/strict';
import {enrichOzonOctoberSales} from '../ozon-october-sales-backfill.mjs';

const day = '2026-10-22';
const rub = amount => ({amount,currency:'RUB'});
const catalogue = [{offer_id:'05532',sku:22,sources:[{sku:11}]}];
const previous = {
  daily:[{day,transactions:2,financeCents:750000}],
  products:[{day,code:'05532',sold:2,returned:1,lines:{
    realization:{'Реализация за вычетом возвратов':750000},
    advertising:{Performance:-1000},
  }}],
};
const row = (id,sku,quantity,amount,price,co,bonus) => ({
  accrual_id:id,date:day,total_amount:rub(amount),
  posting:{products:[{sku,quantity,commission:{
    seller_price:rub(quantity===2?16000:-8000),
    sale_amount:rub(amount),sale_price:rub(price),coinvestment:rub(co),bonus:rub(bonus),
  }}]},
});
const source = [row('1',22,2,15000,7000,100,7900),row('2',11,1,-7500,-4200,-40,-3260)];

test('Октябрь дополняется суммами продаж, соинвеста и цен до СПП', async () => {
  const updated = await enrichOzonOctoberSales(previous,catalogue,async key=>{
    assert.equal(key,day);
    return source;
  });
  assert.deepEqual(updated,{...previous,products:[{
    ...previous.products[0],salesCents:1500000,salesWithCoinvestmentCents:286000,beforeSppCents:800000,
  }]});
  assert.deepEqual(await enrichOzonOctoberSales(updated,catalogue,async()=>source),updated);
  const recovered = await enrichOzonOctoberSales(previous,[{offer_id:'05532',sku:22}],async()=>source,async missing=>{
    assert.deepEqual(missing,['11']);
    return [{offer_id:'05532',sku:11}];
  });
  assert.deepEqual(recovered,updated);
  assert.equal(previous.products[0].salesCents,undefined);
});

test('Октябрьский снимок не дополняется при пропуске, дубле или расхождении реализации', async () => {
  await assert.rejects(enrichOzonOctoberSales(previous,catalogue,async()=>source.slice(0,1)),/DAILY_FINANCE_MISMATCH/);
  await assert.rejects(enrichOzonOctoberSales(previous,catalogue,async()=>[source[0],source[0]]),/DUPLICATE_OR_DATE/);
  await assert.rejects(enrichOzonOctoberSales(previous,[{offer_id:'other',sku:22}],async()=>source),/UNVERIFIED_SALE/);
  const incorrect = {...previous,products:[{...previous.products[0],returned:2}]};
  await assert.rejects(enrichOzonOctoberSales(incorrect,catalogue,async()=>source),/PRODUCT_FINANCE_MISMATCH/);
});

test('Корректировка начисления кабинета не мешает дозагрузить сверенные продажи', async () => {
  const updated = await enrichOzonOctoberSales(previous,catalogue,async()=>[
    ...source,{accrual_id:'3',date:day,total_amount:rub(-85),non_item_fee:{type_id:12}},
  ],undefined,{requireFinanceTotals:false});
  assert.deepEqual(updated.daily,previous.daily);
  assert.equal(updated.products[0].salesWithCoinvestmentCents,286000);
  await assert.rejects(enrichOzonOctoberSales(previous,catalogue,async()=>source.slice(0,1),undefined,
    {requireFinanceTotals:false}),/PRODUCT_FINANCE_MISMATCH/);
});
