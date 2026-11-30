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
