import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectOrderFunnel,nextFunnelPair} from '../wb-order-funnel.mjs';
import {wbFunnelOrder} from '../../src/lib/wbEconomics.js';
import {PGlite} from '@electric-sql/pglite';
import {loadWbRnp,saveOrderFunnel} from '../wb-rnp.mjs';

const day='2026-12-16',prior='2026-12-15',nm=1287756957;
const stats=(date,n)=>({period:{start:date,end:date},orderCount:n,orderSum:1740*n,cancelCount:0});
const row=()=>({product:{nmId:nm,vendorCode:'06169'},statistic:{selected:stats(day,12),past:stats(prior,2)}});
test('Заказы 06169 за 15 и 16 декабря соответствуют воронке по nmID',async()=>{
 const values=await collectOrderFunnel(day,async query=>{
  assert.equal(query.skipDeletedNm,false);
  assert.deepEqual(query.pastPeriod,{start:prior,end:prior});
  assert.deepEqual(query.selectedPeriod,{start:day,end:day});
  return {data:{products:[row()]}};
 });
 assert.deepEqual(wbFunnelOrder({items:values[day],complete:true},String(nm)),{units:12,sum:20880});
 assert.deepEqual(wbFunnelOrder({items:values[prior],complete:true},nm),{units:2,sum:3480});
 assert.equal(wbFunnelOrder({items:values[day],complete:false},nm),null);
 assert.equal(wbFunnelOrder({items:values[day],complete:true},'06169'),null);
 assert.deepEqual(wbFunnelOrder({items:{1:{orders:0,amountCents:0}},complete:true},1),{units:0,sum:0});
});
test('Воронка не вычитает отмены и отклоняет несовпадающий период, дубли и неполные данные',async()=>{
 const get=(...products)=>collectOrderFunnel(day,async()=>({data:{products}}));
 const x=row();
 x.statistic.selected.cancelCount=1;
 assert.equal((await get(x))[day][nm].orders,12);
 await assert.rejects(get(x,x),/FIELDS/);
 await assert.rejects(get(),/RESPONSE/);
 x.statistic.past.period.end=day;
 await assert.rejects(get(x),/FIELDS/);
 x.statistic.past=stats(prior,2);
 x.statistic.past.orderSum=null;
 await assert.rejects(get(x),/FIELDS/);
});
test('Догрузка начинается с текущей пары, затем берёт пропущенные дни',()=>{
 const now=new Date('2026-12-16T10:00:00Z');
 const rows=[day,prior].map(d=>({key:'wbOrderAnalyticsDay:'+d,complete:true,checked:now.toISOString()}));
 assert.equal(nextFunnelPair([],now),day);
 assert.equal(nextFunnelPair(rows,now),'2026-12-14');
 assert.equal(nextFunnelPair(rows,new Date(+now+3600000)),day);
});
test('Оба дня сохраняются вместе, при смене кабинета первый день откатывается',async()=>{
 const db=new PGlite();
 try {
  await db.exec("create table settings(key text primary key,value jsonb,updated_at timestamptz);create table droprise_settings (like settings including all)");
  await db.query("insert into settings(key,value) values('wbApiKey',$1)",[JSON.stringify('test')]);
  const items=await collectOrderFunnel(day,async()=>({data:{products:[row()]}}));
  const entries=Object.fromEntries([day,prior].map(d=>['wbOrderAnalyticsDay:'+d,{items:items[d],complete:true,accountId:'mel'}]));
  await assert.rejects(saveOrderFunnel(db,'melori',entries,'other','mel'),/CREDENTIALS_CHANGED/);
  entries['wbOrderAnalyticsDay:'+prior].accountId='other';
  await assert.rejects(saveOrderFunnel(db,'melori',entries,'test','mel'),/ACCOUNT_CHANGED/);
  assert.deepEqual((await loadWbRnp(db,'melori',prior,day)).days,{});
  entries['wbOrderAnalyticsDay:'+prior].accountId='mel';
  await saveOrderFunnel(db,'melori',entries,'test','mel');
  const saved=await loadWbRnp(db,'melori',prior,day);
  assert.deepEqual(wbFunnelOrder(saved.days[day].orderFunnel,nm),{units:12,sum:20880});
  assert.deepEqual(wbFunnelOrder(saved.days[prior].orderFunnel,nm),{units:2,sum:3480});
  assert.equal(saved.days[day].orderFunnel.accountId,undefined);
  assert.deepEqual((await loadWbRnp(db,'droprise',prior,day)).days,{});
 } finally {await db.close();}
});

import {wbSeller} from '../wb-rnp.mjs';
test('Проверку продавца не повторяем каждую минуту, смена ключа и проекта сбрасывает доверие',async()=>{
 let calls=0;
 const fetcher=async()=>{calls++;return Response.json({sid:'1',name:'ИП Чатова'})};
 await wbSeller('melori','first','Чатова',fetcher,100);
 await wbSeller('melori','first','Чатова',fetcher,60100);
 assert.equal(calls,1);
 await wbSeller('melori','second','Чатова',fetcher,60200);
 await assert.rejects(wbSeller('droprise','second','Капитин',fetcher,60300),/ACCOUNT_MISMATCH/);
 assert.equal(calls,3);
});
test('Воронка текущего дня перепроверяется через 15 минут',()=>{
 const now=new Date('2026-12-16T10:00:00Z');
 const rows=[day,prior].map(d=>({key:'wbOrderAnalyticsDay:'+d,complete:true,checked:now.toISOString()}));
 assert.notEqual(nextFunnelPair(rows,new Date(+now+899999)),day);
 assert.equal(nextFunnelPair(rows,new Date(+now+900000)),day);
});
