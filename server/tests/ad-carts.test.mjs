import test from 'node:test';
import assert from 'node:assert/strict';
import {advertisingDays} from '../wb-rnp.mjs';
import {advertisingTick,reportFunnel} from '../ozon-ad-history.mjs';
import {enrichFrozenCarts} from '../ad-carts.mjs';
import {historyDay} from '../history-policy.mjs';

const day=historyDay();
const article={views:30,clicks:6,orders:0};
const row={date:day,sku:'123',...article};
const campaign=(rows,totals)=>({report:{rows,totals}});

test('WB складывает добавления по приложениям и кампаниям только в рамках артикула и дня',()=>{
 const app=atbs=>({nms:[{nmId:42,views:10,clicks:4,atbs,sum:1}]});
 const data=[{days:[{date:day,apps:[app(2),app(1)]}]},{days:[{date:day,apps:[app(3),{nm:[{nmId:7,views:10,clicks:1,atbs:0,sum:2}]}]}]}];
 const stats=advertisingDays(data,[day])[day];
 assert.equal(stats.cartsComplete,true);
 assert.deepEqual(stats.items[42],{views:30,clicks:12,spendCents:300,carts:6});
 assert.equal(stats.items[7].carts,0);
 for(const invalid of [null,undefined,'',false,-1,1.5]){
  data[0].days[0].apps[1]=app(invalid);
  const partial=advertisingDays(data,[day])[day];
  assert.equal(partial.cartsComplete,false);
  assert.equal(partial.items[42].carts,undefined);
  assert.equal(partial.items[42].clicks,12);
  assert.equal(partial.items[7].carts,0);
 }
});

test('Ozon принимает пропущенный ноль только после сверки с итогом РК',()=>{
 const carts=(rows,totals)=>reportFunnel({a:campaign(rows,totals)})[day]['123'].carts;
 const valid={...row,toCart:'3'};
 assert.equal(carts([row,valid],{toCart:'3'}),3);
 assert.equal(carts([row],{toCart:'0'}),0);
 assert.equal(carts([row,valid]),undefined);
 assert.equal(carts([valid],{toCart:'4'}),undefined);
 assert.equal(carts([valid]),3);
 for(const toCart of [null,' ',false,-1,1.4])assert.equal(carts([{...row,toCart}],{toCart:'0'}),undefined);
 const mixed=reportFunnel({a:campaign([valid]),b:campaign([row]),c:campaign([valid])});
 assert.deepEqual(mixed[day]['123'],{views:90,clicks:18,orders:0});
});

test('Закрытые даты сохраняют прежние показатели при добавлении корзин',()=>{
 const prior={a:{...article,spendCents:101},b:article,c:{...article,carts:1}};
 const fresh={a:{...article,carts:2,spendCents:102},b:{...article,views:31,carts:3},c:{...article,carts:4}};
 const result=enrichFrozenCarts(prior,fresh);
 assert.deepEqual(result.items,{a:{...article,carts:2,spendCents:101},b:article,c:prior.c});
 assert.equal(result.cartsComplete,false);
 assert.equal(prior.a.carts,undefined);
});

test('Ozon объединяет части готовых отчётов и размеры товара в одну ячейку РНП',async t=>{
 const task=id=>({campaigns:[id],from:day,to:day});
 const tasks=[task('1'),task('2')];
 const values=new Map([['ozCfg',{perfId:'id',perfSecret:'test'}],['ozAdSync',{
   phase:'download',mode:'funnelOnly',segments:[{from:day,to:day}],dailyRows:[],tasks,reportIndex:0,
   uuid:'part1',funnelVersion:1,cartVersion:1,funnelBySku:{},
 }]]);
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('select value'))return {rows:[{value:structuredClone(values.get(params[0]))}]};
  if(sql.includes('stock_snapshots'))return {rows:[{payload:{products:[
    {offer_id:'06282_S',sku:123},{offer_id:'06282_M',sku:124},{offer_id:'06282_L',sku:125},
  ]}}]};
  if(sql.startsWith('insert')){values.set(params[0],JSON.parse(params[1]));return {rows:[]};}
  throw Error(sql);
 }};
 t.mock.method(globalThis,'fetch',async url=>{
  if(url.endsWith('/token'))return Response.json({access_token:'test'});
  const product=(sku,views,clicks,toCart)=>({date:day,sku,views,clicks,toCart,ordersMoney:'0,00'});
  return Response.json(url.includes('part1')?{'1':campaign([product(123,2252,164,'5'),product(124,0,0,'0')])}:
   {'2':campaign([product(124,693,53,'4'),product(125,787,65,'2')])});
 });
 await advertisingTick(pool,'melori');
 Object.assign(values.get('ozAdSync'),{nextAt:0,uuid:'part2',phase:'download'});
 await advertisingTick(pool,'melori');
 const ozAd=values.get('ozAd');
 assert.deepEqual(ozAd.funnel[day]['06282'],{views:3732,clicks:282,orders:0,carts:11});
 assert.equal(ozAd.funnelMeta[day].cartsComplete,true);
 assert.deepEqual(values.get('ozAdDay:'+day).funnel,ozAd.funnel[day]);
});
