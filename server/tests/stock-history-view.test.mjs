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
});
test('Архив Ozon возвращает доступное количество и исходное время',()=>{
 const snapshots=sample([]);
 snapshots[0].payload={source:'oz-sum-archive',availableByCode:{'05522':27,'05532':0}};
 const {days}=stockHistoryView(snapshots,'ozon');
 assert.deepEqual(days['2026-11-30'],{
  items:{'05522':27,'05532':0},ownItems:{},capturedAt:'2026-11-30T06:00:00Z',source:'Архив отчёта Ozon по доступным остаткам',
 });
});
