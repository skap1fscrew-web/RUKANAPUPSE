import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {captureTransit,importTransit,transitHistory} from '../wb-transit.mjs';
test('WB переносит последний полный снимок по МСК отдельно по проектам и сохраняет его при ошибке',async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec(`create schema app_private;
 create table app_private.audit(table_name text,row_key text,old_value jsonb,new_value jsonb);
 create table settings(key text,value jsonb);
 create table droprise_settings(key text,value jsonb);
 insert into settings values('wbApiKey','"fixture"');`);
 const report=(at,n)=>({value:{v:2,updatedAt:at,transit:n===null?null:{items:{12:{to:n,from:1}}}}});
 for(const [table,n] of [['settings',3],['droprise_settings',7]]){
  await db.query("insert into app_private.audit values($1,'wbWay',$2,$3)",[table,report('2026-12-15T21:00:00Z',n),report('2026-12-16T12:00:00Z',null)]);
 }
 await importTransit(db);await importTransit(db);
 const read=async project=>(await transitHistory(db,project,'2026-12-16','2026-12-16'))['2026-12-16'].items[12].to;
 assert.equal(await read('droprise'),7);
 const now=new Date('2026-12-16T20:48:00Z');
 await assert.rejects(captureTransit(db,async()=>async()=>new Response('',{status:429}),'melori',now));
 assert.equal(await read('melori'),3);
 await captureTransit(db,async()=>async req=>{
  assert.equal((await req.json()).transitOnly,true);
  return Response.json(report(now.toISOString(),9).value);
 },'melori',now);
 assert.equal(await read('melori'),9);
});
test('WB запрашивает все схемы одним запросом, суммирует размеры',async t=>{
 const {default:run}=await import('../functions/wb-stocks.mjs');
 let calls=0;
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  calls++;
  assert.equal(JSON.parse(opts.body).stockType,'');
  return Response.json({data:{items:[1,2].map(n=>({nmID:n,vendorCode:'06285_'+n,metrics:{stockCount:20,toClientCount:n,fromClientCount:1}}))}});
 });
 const response=await run(new Request('https://internal',{method:'POST',body:JSON.stringify({apiKey:'fixture',transitOnly:true})}));
 const item=(await response.json()).transit.byCode['06285'];
 assert.equal(calls,1);assert.equal(item.to,3);assert.equal(item.from,2);
});
