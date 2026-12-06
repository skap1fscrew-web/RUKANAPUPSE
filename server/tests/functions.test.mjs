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
test('oz-sum разделяет доступный складской остаток и остаток FBO с резервом',async(t)=>{
 const {default:handler}=await import('../functions/oz-sum.mjs');
 let analyticsResponse=Response.json({items:[
  {sku:10,warehouse_id:7,warehouse_name:'РФЦ',offer_id:'06264',available_stock_count:26},
 ]});
 const paths=[];
 t.mock.method(globalThis,'fetch',async(url)=>{
  const path=new URL(url).pathname;
  paths.push(path);
  switch(path){
   case '/v3/posting/fbo/list': return Response.json({postings:[]});
   case '/v4/posting/fbs/list': return Response.json({result:{postings:[]}});
   case '/v1/returns/list': return Response.json({returns:[]});
   case '/v5/product/info/prices': return Response.json({items:[{offer_id:'06264',price:{price:1000}}]});
   case '/v3/product/list': return Response.json({result:{total_items:1,items:[{product_id:1}]}});
   case '/v3/product/info/list': return Response.json({items:[{
    id:1,offer_id:'06264',sku:10,stocks:{stocks:[
     {source:'fbo',present:29,reserved:2},{source:'fbs',present:40,reserved:0},
    ]},
   }]});
   case '/v1/analytics/stocks': return analyticsResponse.clone();
   default: assert.fail('Неожиданный запрос '+path);
  }
 });
 const load=async()=>await (await handler(new Request('https://internal/functions/v1/oz-sum',{
  method:'POST',body:JSON.stringify({clientId:'1',apiKey:'mock',includeBuyouts:false}),
 }))).json();
 const complete=await load();
 assert.equal(complete.stockCoverage.available,true);
 assert.equal(complete.stockCoverage.stock,true);
 assert.equal(complete.stock.n,26);
 assert.equal(complete.stock.sum,26000);
 assert.deepEqual(complete.stock.byWh,{'РФЦ':26});
 assert.equal(complete.stockOnHand['06264'],29);

 analyticsResponse=Response.json({items:[{sku:10,warehouse_id:7,offer_id:'06264'}]});
 const failed=await load();
 assert.equal(failed.ordersComplete,true);
 assert.equal(failed.stockCoverage.available,false);
 assert.equal(failed.stockCoverage.stock,false);
 assert.equal(failed.stock,null);

 analyticsResponse=Response.json({items:[{sku:10,warehouse_id:7,offer_id:'06264',available_stock_count:0}]});
 const empty=await load();
 assert.equal(empty.stockCoverage.available,true);
 assert.equal(empty.stock.n,0);
 assert.equal(paths.includes('/v2/analytics/stock_on_warehouses'),false);
});
