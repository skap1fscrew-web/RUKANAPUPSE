import test from "node:test";
import assert from "node:assert/strict";
import {liveJournalDay} from "../ozon-finance-journal.mjs";

const day="2026-12-10";
const rub=amount=>({currency:"RUB",amount:String(amount)});
const sale=(id,sign,delivery,posting="p1")=>({accrual_id:id,date:day,unit_number:posting,
  total_amount:rub(800*sign+delivery),posting:{products:[{sku:22,quantity:1,commission:{
    sale_amount:rub(1000*sign),seller_price:rub(1500*sign),sale_price:rub(1000*sign),
    bonus:rub(0),coinvestment:rub(0),commission:rub(-200*sign)},
    delivery:{services:[{type_id:32,accrued:rub(delivery)}]}}]}});
const parse=accruals=>liveJournalDay({day,accruals},new Map([["22","05532"]]),null,new Map());

test("Полное сторно исключается из возвратов один раз, проводки остаются в журнале",()=>{
  const result=parse([sale(1,-1,90),sale(2,1,-90),sale(3,-1,90)]);
  assert.equal(result.sales.filter(x=>x.reversal).length,1);
  assert.equal(result.sales.filter(x=>x.reversal)[0].cents,-100000);
  assert.equal(result.rows.filter(x=>x.kind==="refund").length,2);
  assert.equal(result.financeCents,-71000);
});

test("Одинаковые цены и дата сами по себе не означают сторно",()=>{
  for(const refund of [sale(2,-1,0),sale(2,-1,-90),sale(2,-1,80),sale(2,-1,90,"p2")]){
    const parsed=parse([sale(1,1,-90),refund]);
    assert.equal(parsed.sales.length,2);
    assert.ok(!parsed.sales.some(x=>x.reversal));
  }
});
