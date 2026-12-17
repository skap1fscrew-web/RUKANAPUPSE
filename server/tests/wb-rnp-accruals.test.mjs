import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {financeDays, loadWbRnpAccruals} from '../wb-rnp.mjs';

const day = '2026-11-25';
const nextDay = '2026-11-26';
const row = (rrdId, fields) => ({
  rrdId, nmId:280, rrDate:day, currency:'RUB', sellerOperName:'Продажа', docTypeName:'Продажа',
  quantity:1, retailAmount:'2000', forPay:'1500', deliveryService:'0', paidStorage:'0',
  paidAcceptance:'0', penalty:'0', deduction:'0', additionalPayment:'0', cashbackAmount:'0',
  cashbackCommissionChange:'0', cashbackDiscount:'0',
  ...fields,
});

test('WB · удержание и возврат баллов за вайб без типа документа сохраняют знак', () => {
  const charge={sellerOperName:'Сумма баллов, удержанных в рамках акции "Кешбэк за вайб"',docTypeName:'',quantity:0,retailAmount:'0',forPay:'0'};
  const {items}=financeDays([row(1,{...charge,cashbackAmount:'779'}),row(2,{...charge,cashbackAmount:'-20'})])[day];
  assert.equal(items[280].accruals.amountCents,-75900);
  assert.ok(!items[280].accruals.incomplete);
});

test('WB Finance: выручка и количество продаж отдельно от возвратов, начисления по товару без двойного вычета комиссии', () => {
  const sale = row(1, {acquiringFee:'20', ppvzSalesCommission:'200'});
  const result = financeDays([
    sale, sale,
    row(2, {sellerOperName:'Возврат', docTypeName:'Возврат', retailAmount:'1000', forPay:'750'}),
    row(3, {sellerOperName:'Доставка', docTypeName:'', retailAmount:'0', forPay:'0', deliveryService:'25'}),
    row(4, {sellerOperName:'Приёмка', docTypeName:'', retailAmount:'0', forPay:'0', paidAcceptance:'10'}),
    row(5, {sellerOperName:'Компенсация скидки по программе лояльности', retailAmount:'0', forPay:'0', cashbackDiscount:'10'}),
    row(6, {nmId:0, sellerOperName:'Удержание', docTypeName:'', retailAmount:'0', forPay:'0', deduction:'50'}),
  ])[day];
  const accruals = result.items[280].accruals;
  assert.equal(result.hasUnallocatedCharges, true);
  assert.deepEqual(accruals.sales, {cents:200_000,units:1});
  assert.equal(accruals.realizationCents, 100_000);
  assert.equal(accruals.returns, 1);
  assert.equal(accruals.amountCents, 72_500);
  assert.deepEqual(accruals.lines.realization, {
    'К перечислению за продажи':150_000,'Удержано за возвраты':-75_000,
  });
  assert.equal(result.items[0],undefined);
});

test('WB РНП: ставки ИП, расходы кампаний, себестоимость, ROI, возврат, неполный отчёт и старый формат', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table settings(key text primary key,value jsonb);
      create table droprise_settings (like settings including all);
      create table products(data jsonb);
      create table droprise_products (like products including all);
    `);
    const save = (table,key,value) => db.query(`insert into ${table} values ($1,$2)`,[key,JSON.stringify(value)]);
    for (const project of ['melori','droprise']) {
      const products = project === 'melori' ? 'products' : 'droprise_products';
      const table = project === 'melori' ? 'settings' : 'droprise_settings';
      for (const p of [{code:'06204',wb:280}, {code:'not-mapped',wb:281,deletedAt:day}, {code:'06205',wb:282}, {code:'06206',wb:283}]) {
        await db.query(`insert into ${products} values ($1)`,[JSON.stringify(p)]);
      }
      const history = financeDays([
        row(1,{retailAmount:'2100'}),
        row(2,{rrDate:nextDay,sellerOperName:'Возврат',docTypeName:'Возврат'}),
        row(3,{nmId:282,forPay:null}),
        row(4,{nmId:283,sellerOperName:'Удержание',docTypeName:'',retailAmount:'0',forPay:'0',
          deduction:'50',bonusTypeName:'ВБ.Продвижение'}),
      ]);
      for (const [date,value] of Object.entries(history)) await save(table,'wbFinanceDay:'+date,value);
      await save(table,'wbFinanceDay:2026-11-24',{items:{},complete:true});
      await save(table,'wbFunnelDay:'+day,{complete:true,spendComplete:true,items:{280:{spendCents:10_000},283:{spendCents:5_000}}});
      await save(table,'inventoryCost:'+day,{version:2,day,direct:true,uncertain:false,items:{'06204':{average:500,uncertain:false}}});
    }
    await save('settings','taxRate:kapitin:2026-11',{regime:'usn-income',rate:6,vatRate:5});
    await save('settings','taxRate:chatova:2026-11',{regime:'ausn-income',rate:8,vatRate:0});
    const melori = await loadWbRnpAccruals(db,'melori','2026-11-24',nextDay,true);
    const droprise = await loadWbRnpAccruals(db,'droprise','2026-11-24',nextDay,true);
    assert.deepEqual(melori.codes,['06204','06205','06206']);
    assert.equal(melori.days[day].items['06206'].amountCents,-5_000);
    assert.deepEqual(melori.days[day].items['06206'].lines.advertising,{'Продвижение WB по отчёту':-5_000});
    assert.equal(melori.days['2026-11-24'],undefined);
    assert.equal(melori.days[day].items['06204'].sales.cents,210_000);
    assert.equal(melori.days[day].items['06204'].amountCents,140_000);
    assert.equal(melori.days[day].items['06204'].tax.totalCents,16_800);
    assert.equal(melori.days[day].items['06204'].profit.totalCents,73_200);
    assert.equal(melori.days[day].items['06204'].profit.roi,1.464);
    assert.equal(droprise.days[day].items['06204'].tax.totalCents,22_000);
    assert.equal(droprise.days[day].items['06204'].profit.totalCents,68_000);
    assert.equal(melori.days[day].items['06205'].profit.unavailable,'Часть операций по товару требует сверки');
    const refund = melori.days[nextDay].items['06204'];
    assert.equal(refund.sales,undefined);
    assert.equal(refund.tax.totalCents,-16_000);
    assert.equal(refund.profit.costCents,-50_000);
    assert.equal(refund.profit.totalCents,-84_000);
    assert.equal(refund.profit.roi,null);
    assert.equal(refund.profit.approximate,true);
  } finally {await db.close();}
});

import {payoutAccrual} from '../wb-rnp-accruals.mjs';
test('Компенсация скидки не увеличивает перечисление второй раз',()=>{
 const item={amountCents:3520925,lines:{compensation:{'Компенсация скидки по программе лояльности':95600}}};
 const corrected=payoutAccrual(item);
 assert.equal(corrected.amountCents,3425325);
 assert.equal(payoutAccrual(corrected).amountCents,3425325);
 assert.equal(item.amountCents,3520925);
});
