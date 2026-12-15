import {test} from 'node:test';
import assert from 'node:assert/strict';
import {liveJournalDay,summarizeOzonJournal} from '../ozon-finance-journal.mjs';

const day='2026-09-02';
const rub=amount=>({amount:String(amount),currency:'RUB'});
const rates=new Map([['2026-09',{regime:'usn-income',rate:6,vatRate:0}]]);
const parse=accruals=>liveJournalDay({day,accruals},new Map([['1','01234']]),null,new Map());
const report=(parsed,tax=rates)=>summarizeOzonJournal([parsed],day,day,day,'2026-12-16',tax,new Map());

test('Компенсация Ozon входит в итог кабинета, без приписывания её товару',()=>{
  const parsed=parse([1000,-100].map((amount,i)=>({date:day,accrual_id:i+1,
    total_amount:rub(amount),non_item_fee:{type_id:25}})));
  const r=report(parsed);
  assert.equal(r.metrics.all.taxCents,5400);
  assert.equal(r.metrics.all.profitCents,84600);
  assert.equal(r.dailyMetrics[day].profitCents,84600);
  assert.equal(r.metrics.all.realizationCents,0);
  assert.equal(r.products.length,0);
  assert.ok(r.rows.every(x=>x.scope==='pending'));
  assert.equal(report(parsed,new Map()).metrics.all.profitCents,null);
});

test('В переходном формате комиссию подтверждает итог операции Ozon',()=>{
  const entry={date:day,accrual_id:1,total_amount:rub(133.72),posting:{products:[{
    sku:1,quantity:1,commission:{bonus:rub(0),sale_price:rub(227.84),coinvestment:rub(2.28),
      sale_amount:rub(230.12),seller_price:rub(220),commission:rub(-54.12),sale_commission:rub(-44)},
    delivery:{services:[{type_id:32,accrued:rub(-17.28)},{type_id:98,accrued:rub(-25)}]},
  }]}};
  const parsed=parse([entry]);
  assert.equal(parsed.rows.find(x=>x.kind==='commission').cents,-5412);
  assert.equal(parsed.sales[0].taxBase,23012);
  assert.equal(parsed.rows.reduce((s,x)=>s+x.cents,0),13372);
  const original=parse([{...entry,total_amount:rub(143.84)}]);
  assert.equal(original.rows.find(x=>x.kind==='commission').cents,-4400);
  const unknown=parse([{...entry,total_amount:rub(133.73)}]);
  assert.equal(unknown.rows.length,1);
  assert.equal(report(unknown).metrics.all.profitCents,null);
});
