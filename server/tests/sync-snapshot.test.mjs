import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {importSnapshot,EXPORT_TABLES} from '../scripts/import-snapshot.mjs';
import {syncSnapshot} from '../scripts/sync-snapshot.mjs';

const setup=async()=>{
 const db=new PGlite();
 await db.exec(await readFile(new URL('../sql/001-core.sql',import.meta.url),'utf8'));
 const pool={connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
 return {db,pool};
};
const empty=()=>({format:1,source:'ubfqwbdvrynbmydmcysp',tables:Object.fromEntries(EXPORT_TABLES.map(t=>[t,[]])),users:[]});
const product=(id,name)=>({id,data:{name},updated_at:'2026-11-28T10:00:00Z'});

test('Финальный снимок применяет только изменения и сохраняет сессии пользователей',async()=>{
 const {db,pool}=await setup();
 try{
  const before=empty();
  before.tables.products=[product('490d0d75-748c-4fab-863a-cefdbe155705','Старый'),product('490d0d75-748c-4fab-863a-cefdbe155706','Удаляемый')];
  before.tables.allowed_emails=[{email:'user@example.com'}];
  before.users=[{id:'490d0d75-748c-4fab-863a-cefdbe155707',email:'user@example.com',password_hash:'$2b$12$old',disabled:false,created_at:'2026-11-28T10:00:00Z'}];
  await importSnapshot(pool,before);
  await db.query("INSERT INTO app_private.sessions(token_hash,user_id,csrf,expires_at) VALUES('s',$1,'c',now()+interval '1 day')",[before.users[0].id]);
  const after=structuredClone(before);
  after.tables.products=[product(before.tables.products[0].id,'Новый'),product('490d0d75-748c-4fab-863a-cefdbe155708','Добавленный')];
  after.tables.allowed_emails.push({email:'other@example.com'});
  after.users[0].password_hash='$2b$12$new';
  const report=await syncSnapshot(pool,before,after);
  assert.deepEqual(report.tables.find(x=>x.table==='products'),{table:'products',inserted:1,updated:1,deleted:1});
  assert.equal((await db.query('SELECT count(*) AS n FROM app_private.sessions')).rows[0].n,1);
  assert.equal((await db.query('SELECT data FROM products WHERE id=$1',[before.tables.products[0].id])).rows[0].data.name,'Новый');
  assert.equal((await db.query('SELECT password_hash FROM app_private.users')).rows[0].password_hash,'$2b$12$new');
 }finally{await db.close();}
});

test('Финальная синхронизация отказывается перезаписать изменившуюся цель',async()=>{
 const {db,pool}=await setup();
 try{
  const before=empty();before.tables.products=[product('490d0d75-748c-4fab-863a-cefdbe155705','Оригинал')];
  await importSnapshot(pool,before);
  await db.query('UPDATE public.products SET data=$1',[JSON.stringify({name:'Локальное изменение'})]);
  const after=structuredClone(before);after.tables.products=[product(before.tables.products[0].id,'Источник')];
  await assert.rejects(()=>syncSnapshot(pool,before,after),/Цель изменилась/);
  assert.equal((await db.query('SELECT data FROM products')).rows[0].data.name,'Локальное изменение');
 }finally{await db.close();}
});

test('Ошибка во время применения откатывает уже изменённые строки',async()=>{
 const {db,pool}=await setup();
 try{
  const before=empty();before.tables.products=[product('490d0d75-748c-4fab-863a-cefdbe155705','Оригинал')];
  await importSnapshot(pool,before);
  const after=structuredClone(before);
  after.tables.products=[product(before.tables.products[0].id,'Не сохранять'),product('bad-uuid','Ошибка')];
  await assert.rejects(()=>syncSnapshot(pool,before,after));
  assert.equal((await db.query('SELECT data FROM public.products')).rows[0].data.name,'Оригинал');
  assert.equal((await db.query('SELECT count(*) AS n FROM public.products')).rows[0].n,1);
 }finally{await db.close();}
});
