import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {legacyRest} from '../legacy-rest.mjs';
const setup=async()=>{const db=new PGlite();for(const name of ['001-core.sql','002-blogger.sql'])await db.exec(await readFile(new URL('../sql/'+name,import.meta.url),'utf8'));return {db,pool:{query:(...a)=>db.query(...a),connect:async()=>({query:(...a)=>db.query(...a),release(){}})}};};
test('Внутренний REST отдаёт облегчённые поля уведомлений',async()=>{
 const {db,pool}=await setup();try{await db.query('insert into jobs(id,data) values($1,$2)',['test',JSON.stringify({id:'test',title:'Задача',assignees:['a'],files:['not-needed']})]);
 const r=await legacyRest(pool,new Request('https://internal/rest/v1/jobs?select=id,title:data-%3Etitle,assignees:data-%3Eassignees'));assert.deepEqual(await r.json(),[{id:'test',title:'Задача',assignees:['a']}]);}finally{await db.close();}
});
test('Добавление блогера атомарно и повтор запроса не дублирует запись',async()=>{
 const {db,pool}=await setup();try{
 const id='490d0d75-748c-4fab-863a-cefdbe155705',requestId='490d0d75-748c-4fab-863a-cefdbe155706';
 await db.query('insert into allowed_emails(email) values($1)',['owner@example.test']);
 await db.query('insert into settings(key,value) values($1,$2)',['profiles',JSON.stringify([{id:'owner',email:'owner@example.test'}])]);
 await db.query('insert into products(id,data) values($1,$2)',[id,JSON.stringify({id,name:'Товар',rnp:{}})]);
 const body={p_actor:'owner',p_request:requestId,p_product:id,p_date:'2026-11-28',p_entry:{integ:100},p_blogger:{name:'Тестовый блогер'}};
 const send=()=>legacyRest(pool,new Request('https://internal/rest/v1/rpc/save_telegram_blogger',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
 const a=await (await send()).json(),b=await (await send()).json();assert.deepEqual(a,b);
 const p=(await db.query('select data from products')).rows[0].data;assert.equal(p.rnp.entries['bloggers:2026-11-28'].length,1);
 assert.equal((await db.query("select value from settings where key='bloggerDB'")).rows[0].value.length,1);
 await db.query('delete from allowed_emails');await assert.rejects(send);
 }finally{await db.close();}
});
test('Собранные обработчики исполняются в Node и не обращаются наружу без входных данных',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('External request in test');};
 try{
  for(const name of ['wb-stocks','wb-adv','wb-funnel','wb-orders','wb-sales','wb-orders-sum','oz-sum','oz-adv','ms-stock','tg-blogger','tg-tick']){
   const handler=(await import('../functions/'+name+'.mjs')).default;assert.equal(typeof handler,'function');
   const r=await handler(new Request('https://internal/functions/v1/'+name,{method:'POST',headers:{'content-type':'application/json'},body:'{}'}));assert.ok(r instanceof Response);assert.ok(r.status>=400&&r.status<500,name+': '+r.status);
  }
 }finally{globalThis.fetch=original;}
});
