import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {importSnapshot,EXPORT_TABLES} from '../scripts/import-snapshot.mjs';
const setup=async()=>{const db=new PGlite();await db.exec(await readFile(new URL('../sql/001-core.sql',import.meta.url),'utf8'));const pool={query:(...a)=>db.query(...a),connect:async()=>({query:(...a)=>db.query(...a),release(){}})};return {db,pool};};
const snapshot=()=>({format:1,source:'ubfqwbdvrynbmydmcysp',tables:Object.fromEntries(EXPORT_TABLES.map(t=>[t,[]])),users:[]});
test('Перенос проверяет содержимое, даты и не меняет идентификаторы',async()=>{
 const {db,pool}=await setup();try{
 const copy=snapshot();copy.tables.products=[{id:'490d0d75-748c-4fab-863a-cefdbe155705',data:{id:'490d0d75-748c-4fab-863a-cefdbe155705',name:'Товар',rnp:{cells:{'orders:2026-11-28':3}},image:'data:image/png;base64,TEST'},updated_at:'2026-11-28T10:00:00.123456Z'}];
 copy.tables.jobs=[{id:'legacy-id',data:{id:'legacy-id',productId:copy.tables.products[0].id,files:[{name:'Тест',data:'data:...'}]},updated_at:'2026-11-28T10:00:00Z'}];
 const result=await importSnapshot(pool,copy);assert.equal(result.find(t=>t.table==='products').rows,1);assert.equal((await db.query('select data from jobs')).rows[0].data.productId,copy.tables.products[0].id);
 await assert.rejects(()=>importSnapshot(pool,copy),/не пуста/);
 }finally{await db.close();}
});
test('Снимок Zakupki и неизвестные таблицы не принимаются',async()=>{
 const {db,pool}=await setup();try{const wrong=snapshot();wrong.source='crjmkzyzskgbmhkwikjv';await assert.rejects(()=>importSnapshot(pool,wrong),/основной базы/);const extra=snapshot();extra.tables.purchases=[];await assert.rejects(()=>importSnapshot(pool,extra),/набор таблиц/);}finally{await db.close();}
});
test('Ошибка импорта откатывает весь снимок',async()=>{
 const {db,pool}=await setup();try{const copy=snapshot();copy.tables.products=[{id:'490d0d75-748c-4fab-863a-cefdbe155705',data:{name:'Тест'},updated_at:'2026-11-28T10:00:00Z'}];copy.tables.jobs=[{id:'bad',data:{},unknown:'unexpected'}];await assert.rejects(()=>importSnapshot(pool,copy));assert.equal((await db.query('select count(*) as n from products')).rows[0].n,0);}finally{await db.close();}
});
