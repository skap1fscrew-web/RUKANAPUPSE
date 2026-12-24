import test from 'node:test';import assert from 'node:assert/strict';
import {stockHistoryView} from '../stock-history-view.mjs';
const sample=rows=>[{snapshot_day:'2026-11-30',captured_at:'2026-11-30T06:00:00Z',payload:{rows}}];
test('WB склады и размеры объединяются по nmId, ноль сохраняется',()=>{
 const {days}=stockHistoryView(sample([{nmId:12,quantity:0},{nmId:13,quantity:2},{nmId:13,quantity:3}]),'wb');
 assert.deepEqual(days['2026-11-30'].items,{'12':0,'13':5});
});
test('Ozon доступный остаток объединяется по модели; доставки и сводные stocks не прибавляются',()=>{
 const {days}=stockHistoryView(sample([{offer_id:'06186_L',available_stock_count:2,outbound_pending_delivery:7},{offer_id:'06186_M',available_stock_count:3},{offer_id:'01111',valid_stock_count:8}]),'ozon');
 assert.deepEqual(days['2026-11-30'].items,{'06186':5});
});
test('Наш склад берётся только из FBS Ozon, резерв входит в общий остаток',()=>{
 const snapshots=sample([]);
 snapshots[0].payload.products=[{offer_id:'06186_L',stocks:{stocks:[{source:'fbo',present:100,reserved:0},{source:'fbs',present:8,reserved:2}]}},{offer_id:'06186_M',stocks:{stocks:[{source:'fbs',present:0,reserved:0}]}}];
 const {days}=stockHistoryView(snapshots,'ozon');
 assert.deepEqual(days['2026-11-30'].ownItems,{'06186':{quantity:8,reserved:2,available:6}});
 assert.deepEqual(days['2026-11-30'].items,{});
});
test('Остаток Ozon равен нулю, когда снимок подтверждает отсутствие FBO по всем размерам',()=>{
 const variant=(offer_id,...stocks)=>({offer_id,stocks:{stocks}});
 const fbs=present=>({source:'fbs',present,reserved:0});
 const fbo=present=>({source:'fbo',present,reserved:0});
 const snapshots=sample([
  {offer_id:'06281_S',available_stock_count:5},
  {offer_id:'06282_S',available_stock_count:null},
 ]);
 snapshots[0].payload.products=[
  variant('06285_S',fbs(30)),variant('06285_M',fbs(15)),variant('06285_L',fbs(5)),
  variant('06281_S',fbs(60)),variant('06282_S',fbs(115)),
  variant('06283_S',fbs(30)),variant('06283_M'),variant('06284_S',fbo(0)),
 ];
 const {days}=stockHistoryView(snapshots,'ozon');
 assert.deepEqual(days['2026-11-30'].items,{'06285':0,'06281':5,'06284':0});
 assert.equal(days['2026-11-30'].ownItems['06285'].quantity,50);
 assert.deepEqual(stockHistoryView([],'ozon').days,{});
});
test('Архив Ozon возвращает доступное количество и исходное время',()=>{
 const snapshots=sample([]);
 snapshots[0].payload={source:'oz-sum-archive',availableByCode:{'05522':27,'05532':0}};
 const {days}=stockHistoryView(snapshots,'ozon');
 assert.deepEqual(days['2026-11-30'],{
  items:{'05522':27,'05532':0},ownItems:{},capturedAt:'2026-11-30T06:00:00Z',source:'Архив отчёта Ozon по доступным остаткам',
 });
});
test('РНП берёт архив только при отсутствии основного снимка за тот же день',async()=>{
 const {createApp}=await import('../app.mjs');
 const availableByCode={'05522':27};
 const pool={query:async(sql)=>{
  if(sql.includes('app_private.sessions'))return {rows:[{id:'user',email:'test@example.test',csrf:'csrf'}]};
  if(sql.includes('app_private.stock_snapshots'))return {rows:[{
   snapshot_day:'2026-12-03',captured_at:'2026-12-03T20:59:18Z',
   payload:{rows:[{offer_id:'05522',available_stock_count:25}]},
  }]};
  if(sql.includes('public.droprise_settings'))return {rows:['2026-12-03','2026-12-04','2026-12-05'].map(day=>day==='2026-12-05'?{
   key:'ozonStockArchive:'+day,value:{source:'ozon-turnover',periodEnd:day+'T23:59:59.999+03:00',availableByCode},
  }:({
   key:'ozonStockArchive:'+day,value:{source:'oz-sum-archive',capturedAt:day+'T20:34:00Z',availableByCode},
  }))};
  return {rows:[]};
 }};
 const app=createApp({pool,origin:'https://test',serviceKey:'x'.repeat(32)});
 const response=await app(new Request('https://test/api/stock-history?project=droprise&marketplace=ozon&from=2026-12-03&to=2026-12-05',{headers:{cookie:'allplugs_session=test'}}));
 assert.equal(response.status,200);
 const {days}=await response.json();
 assert.equal(days['2026-12-05'].turnover,true);
 assert.equal(days['2026-12-05'].items['05522'],27);
 assert.equal(days['2026-12-03'].items['05522'],25);
 assert.equal(days['2026-12-04'].items['05522'],27);
});
