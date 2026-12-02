import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OZON_MOSKVIN,buildOzonFinancePilot,summarizeOzonFinance,validOzonFinanceRange} from '../ozon-finance-summary.mjs';

const one='2026-10-01', two='2026-10-02';
const rub=value=>({amount:String(value),currency:'RUB'});
const noItem=(id,type,amount,unit_number)=>({accrual_id:id,date:one,unit_number,non_item_fee:{type_id:type},total_amount:rub(amount)});
const posting=(id,day,sku,quantity,sale,commission)=>({accrual_id:id,date:day,unit_number:'111-222-1',total_amount:rub(sale+commission),
  posting:{products:[{sku,quantity,commission:{sale_amount:rub(sale),sale_commission:rub(commission)}}]}});
function source(){
  const fees=[posting(1,one,11,2,1000,-300),posting(2,one,12,1,400,-100),
    noItem(3,25,50),noItem(4,57,20,'22.09.26-30.09.26'),noItem(5,41,-40),noItem(6,96,-10),noItem(7,84,-15)];
  return {
    accrualDays:Array.from({length:31},(_,i)=>({day:`2026-10-${String(i+1).padStart(2,'0')}`,accruals:i===0?fees:i===1?[posting(8,two,11,1,-500,150)]:[]})),
    types:[{id:57,description:'Корректировка стоимости услуг'},{id:96,description:'Ускоренный сбор отзывов'}],
    catalog:[{skus:[11],offer:'00011',name:'Товар 11'},{skus:[12],offer:'00012',name:'Товар 12'}],
    orders:[{id:'one',status:'delivered',created:'2026-09-30T21:00:00Z',products:[{sku:11,offer:'00011',quantity:2,price:rub(500)}]},
      {id:'two',status:'cancelled',created:'2026-10-01T22:00:00Z',products:[{sku:12,offer:'00012',quantity:1,price:rub(400)}]}],
    clicks:[{day:one,sku:11,cents:4500}],campaignClicks:{[one]:4600,[two]:0},
    compensation:{day:one,number:'11',lines:[{sku:11,offer:'00011',cents:2000},{sku:12,offer:'00012',cents:3000}]},
    costs:[{day:one,sku:11,cents:24000}],
  };
}
test('Начисления сходятся после привязки компенсаций и замены расхода за клик данными Performance',()=>{
  const pilot=buildOzonFinancePilot(source());
  assert.equal(pilot.accountId,OZON_MOSKVIN.accountId);
  const {totals,products,account,pending,structure}=summarizeOzonFinance(pilot,one,one);
  assert.equal(totals.realizationCents,140000);
  assert.equal(totals.financeCents,100500);
  assert.equal(totals.attributionDifference,500);
  assert.equal(totals.campaignClicksDifference,100);
  assert.deepEqual(account.map(row=>row.cents),[2000,-1500]);
  assert.equal(account[0].note,'Период услуг 22.09.26-30.09.26');
  assert.equal(pending[0].label,'Ускоренный сбор отзывов');
  assert.equal(products[0].lines.compensation['Товарная компенсация · отчёт № 11'],2000);
  assert.equal(products[0].profitCents,43500);
  assert.equal(products[1].profitCents,null);
  assert.equal(totals.profitCents,null);
  assert.equal(totals.buyoutCents,null);
  assert.equal(totals.quantity,2);
  assert.equal(totals.orderedCents,100000);
  assert.equal(structure[0].quantity,totals.quantity);
  const second=summarizeOzonFinance(pilot,two,two);
  assert.equal(second.totals.quantity,0);
  assert.equal(second.totals.realizationCents,-50000);
  assert.equal(second.products[0].returned,1);
});
test('Ошибки сверки и периоды вне октября отклоняются',()=>{
  const data=source();
  data.compensation.lines[0].cents--;
  assert.throws(()=>buildOzonFinancePilot(data),/компенсациях/);
  const broken=source();
  broken.accrualDays[0].accruals[0].total_amount=rub(701);
  assert.throws(()=>buildOzonFinancePilot(broken),/Расхождение/);
  assert.equal(validOzonFinanceRange(OZON_MOSKVIN.from,OZON_MOSKVIN.to),true);
  assert.equal(validOzonFinanceRange('2026-09-30',one),false);
  assert.equal(validOzonFinanceRange(two,one),false);
});
