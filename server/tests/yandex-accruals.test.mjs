import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ymAccrualDay} from '../yandex-accruals.mjs';
import {deliveryMismatches} from '../yandex-realization.mjs';
import {reconcileYmOrders,YM_CLIENT,YM_CAMPAIGNS} from '../yandex-rnp.mjs';

const day=()=>({
  items:{'05532':{sales:1}},
  realization:{'05532':{sold:1,soldCents:653000,returned:0,returnedCents:0,
    tax:{totalCents:52240},profit:{costCents:206171}}},
  services:{'05532':{'placement.json':293850,'payment_accepting.json':12,'payment_transfer.json':10448}},
  logistics:{'05532':{services:{'express_delivery.json':{grossCents:52240}}}}
});
test('ЯМ 05532 09.12: удержания и налог вычитаются один раз',()=>{
  const item=ymAccrualDay(day()).items['05532'];
  assert.equal(item.amountCents,296450);
  assert.equal(item.profit.totalCents,38039);
  assert.equal(item.profit.roi,38039/206171);
});
test('Расхождения только по затронутым товарам, нет ложной прибыли',()=>{
  const data=day();
  data.items.x={sales:2};
  assert.deepEqual(deliveryMismatches(data.items,data.realization),['x']);
  const result=ymAccrualDay(data);
  assert.deepEqual(result.mismatches,['x']);
  assert.equal(result.items.x.amountCents,null);
  assert.equal(result.items['05532'].profit.totalCents,38039);
  for(const key of ['realization','services','logistics'])
    assert.ok(ymAccrualDay({...data,[key]:null}).items['05532'].profit.unavailable);
});
test('Услуги вне продажи, возврат себестоимости и корректировка комиссии',()=>{
  const data={items:{},realization:{x:{sold:0,soldCents:0,returned:1,returnedCents:10000,
    profit:{costCents:-2000},tax:{totalCents:-800}}},logistics:{},
    services:{x:{'placement.json':-1000},y:{'boost.json':500},z:{'unknown.json':100}}};
  const {items}=ymAccrualDay(data);
  assert.equal(items.x.profit.totalCents,-6200);
  assert.equal(items.y.profit.totalCents,-500);
  assert.equal(items.z.amountCents,null);
});
test('Поздняя отмена исправляет только заказы в пределах подтверждённого охвата',()=>{
  const d='2026-12-04',item={orders:1,orderSum:100,sales:2,logistics:42};
  const days={[d]:{complete:true,dateBasis:'order-created',items:{'05532':item}}};
  const cache={complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:d,
    checkedAt:'2026-12-17T12:00:00Z',orders:[{id:'1',campaignId:YM_CAMPAIGNS[0],creationDate:d,
    currency:'RUR',status:'CANCELLED_IN_PROCESSING',items:[{shopSku:'05532',count:1}],commissions:[]}]};
  for(const params of [{clientId:1},{campaignIds:[]},{coverageFrom:'2026-12-05'},{complete:false}]){
    reconcileYmOrders({...cache,...params},days,d,d);
    assert.equal(item.orders,1);
  }
  reconcileYmOrders(cache,days,d,d);
  assert.deepEqual([item.orders,item.orderSum,item.sales,item.logistics],[0,null,2,42]);
});

import {attachYmDeliveryDates,extendYmOrders} from '../yandex-rnp.mjs';
test('Восстанавливаем доставку возврата только по одному дню и магазину',()=>{
 const campaign=YM_CAMPAIGNS[1], make=id=>({campaignId:campaign,id,status:'RETURNED',creationDate:'2026-09-10'});
 const orders=['1','2','3'].map(make);
 const sale=(id,day,c=campaign)=>({campaign:String(c),day,operations:{[JSON.stringify(['sold/'+id+'/sku',0])]:[]}});
 attachYmDeliveryDates(orders,[sale(1,'2026-09-11'),sale(2,'2026-09-11',YM_CAMPAIGNS[0]),sale(3,'2026-09-11'),sale(3,'2026-09-12')]);
 assert.deepEqual(orders.map(o=>o.deliveredAt),['2026-09-11',undefined,undefined]);
});
test('Загрузка архива ЯМ не продвигает границу при ошибке API',async()=>{
 const pool={query:async(sql,[key])=>{assert.match(sql,/^select/);return {rows:[{value:key==='ymCfg'?{businessId:1}:{complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,coverageFrom:'2026-10-22'}}]}}};
 await assert.rejects(extendYmOrders(pool,{fetcher:async()=>new Response('',{status:500})}),/YM_HTTP_500/);
});
