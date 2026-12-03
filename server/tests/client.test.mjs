import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTimewebClient} from '../../src/lib/timeweb.js';
test('Клиент читает больше 1000 строк и передаёт CSRF только серверу',async()=>{
 const calls=[];const c=createTimewebClient({fetcher:async(path,init)=>{calls.push({path,init});if(path==='/api/auth/session')return Response.json({user:{id:'u',email:'u@test'},csrf:'csrf'});if(path==='/api/events')return Response.json({cursor:'15'});if(path==='/api/data/query'){assert.equal(init.credentials,'include');assert.equal(init.headers['x-csrf-token'],'csrf');const b=JSON.parse(init.body);return Response.json({data:Array.from({length:b.offset===0?1000:1},(_,i)=>({id:b.offset+i}))});}throw Error(path);}});
 const result=await c.from('products').select('id,data');assert.equal(result.error,null);assert.equal(result.data.length,1001);assert.equal(calls.filter(x=>x.path==='/api/data/query').length,2);
});
test('Ошибка не маскируется пустым списком',async()=>{
 const c=createTimewebClient({fetcher:async()=>Response.json({error:'Нет доступа'},{status:401})});const result=await c.from('jobs').select();assert.equal(result.data,null);assert.match(result.error.message,/Нет доступа/);
});
test('Загрузка проекта повторяет чтение после пустого 502 и обрыва JSON',async()=>{
 const delays=[];
 let sessionAttempts=0,readAttempts=0;
 const client=createTimewebClient({
  scope:{setTimeout(resolve,delay){delays.push(delay);resolve();}},
  async fetcher(path){
   if(path==='/api/auth/session'){
    if(++sessionAttempts===1)return new Response(null,{status:502});
    return Response.json({user:{id:'u'},csrf:'csrf'});
   }
   if(path==='/api/events')return Response.json({cursor:'10'});
   assert.equal(path,'/api/data/query');
   if(++readAttempts===1)return new Response('{"data":[');
   if(readAttempts===2)return new Response(null,{status:502});
   return Response.json({data:[{id:'p1'}]});
  },
 });
 assert.deepEqual(await client.from('products').select(),{data:[{id:'p1'}],error:null});
 assert.deepEqual(delays,[1000,1000,3000]);
});
test('Запись после пустого 502 не повторяется',async()=>{
 let writeAttempts=0;
 const client=createTimewebClient({
  scope:{setTimeout(){assert.fail('Запись не должна повторяться');}},
  async fetcher(path){
   if(path==='/api/auth/session')return Response.json({user:{id:'u'},csrf:'csrf'});
   if(path==='/api/events')return Response.json({cursor:'10'});
   assert.equal(path,'/api/data/query');
   writeAttempts++;
   return new Response(null,{status:502});
  },
 });
 const {data,error}=await client.from('jobs').upsert({id:'j1'});
 assert.equal(data,null);
 assert.equal(error.status,502);
 assert.equal(writeAttempts,1);
});
test('Канал не теряет курсор после сетевой ошибки и отключается при закрытии',async()=>{
 let tick,cleared=false,fail=true;const seen=[];const paths=[];
 const c=createTimewebClient({scope:{setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{cleared=true;}},fetcher:async(path)=>{paths.push(path);if(path==='/api/auth/session')return Response.json({user:{id:'u'},csrf:'csrf'});if(path==='/api/events')return Response.json({cursor:'10'});if(fail)throw Error('offline');return Response.json({cursor:'11',events:[{table:'jobs',eventType:'DELETE',old:{id:'a'},new:{}}]});}});
 const ch=c.channel('x').on('postgres_changes',{table:'jobs'},e=>seen.push(e)).subscribe();await new Promise(r=>setTimeout(r,5));fail=false;await tick();assert.ok(paths.filter(p=>p.endsWith('since=10')).length>=2);assert.equal(seen[0].old.id,'a');c.removeChannel(ch);assert.equal(cleared,true);
});
