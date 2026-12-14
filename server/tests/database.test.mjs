import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {compileQuery,runQuery,changes} from '../data.mjs';
import {createApp} from '../app.mjs';
import {sessionCookie} from '../auth.mjs';
import bcrypt from 'bcryptjs';
let db,pool,app,cookie,csrf;
const id='490d0d75-748c-4fab-863a-cefdbe155705';
const origin='https://allplugs.test',serviceKey='not-a-real-secret'.repeat(3);
before(async()=>{
 db=new PGlite();await db.exec(await readFile(new URL('../sql/001-core.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../sql/002-blogger.sql',import.meta.url),'utf8'));
 pool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
 await db.query('insert into public.allowed_emails(email) values($1)',['owner@example.test']);
 await db.query('insert into app_private.users(id,email,password_hash) values($1,$2,$3)',[id,'owner@example.test',await bcrypt.hash('password-strong',4)]);
 app=createApp({pool,origin,secure:false,serviceKey,sendMail:async()=>{},loadFunction:async()=>()=>Response.json({ok:true}),logger:{error(){}}});
});
after(async()=>db?.close());
const call=async(path,body,headers={})=>app(new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}));
test('Анонимный запрос не видит данные',async()=>{assert.equal((await call('/api/data/query',{table:'products'})).status,401);assert.equal((await call('/rest/v1/settings')).status,401);assert.equal((await call('/api/wb-rnp?project=droprise&from=2026-12-01&to=2026-12-02')).status,401);assert.equal((await call('/api/wb-calculator-context?project=droprise&code=05532')).status,401);assert.equal((await call('/api/yandex-rnp?project=droprise&from=2026-12-01&to=2026-12-02')).status,401);});
test('Неизвестные таблицы, столбцы и SQL-инъекции отвергаются',()=>{
 for(const table of ['auth.users','allowed_emails','__proto__','products; drop table jobs'])assert.throws(()=>compileQuery({table}));
 assert.throws(()=>compileQuery({table:'jobs',select:'id,(select password_hash from app_private.users)'}));
 const q=compileQuery({table:'jobs',filters:[{column:'id',operator:'eq',value:"x' OR true--"}]});assert.ok(!q.text.includes('OR true'));assert.equal(q.values[0],"x' OR true--");
 assert.throws(()=>compileQuery({table:'jobs',operation:'delete'}));
});
test('Вход сохраняет исходный bcrypt-пароль и выдаёт HttpOnly cookie',async()=>{
 const r=await call('/api/auth/login',{email:'owner@example.test',password:'password-strong'});assert.equal(r.status,200);cookie=r.headers.get('set-cookie').split(';')[0];const j=await r.json();csrf=j.csrf;assert.equal(j.user.id,id);assert.ok(r.headers.get('set-cookie').includes('HttpOnly'));assert.ok(sessionCookie('abc').includes('Secure'));
});
test('WB: неправильный проект, период и окно не доходят до SQL; пустая история читается авторизованно',async()=>{
 assert.equal((await call('/api/wb-rnp?project=other&from=2026-12-01&to=2026-12-02')).status,400);assert.equal((await call('/api/wb-rnp?project=droprise&from=2026-99-01&to=2026-99-02')).status,400);assert.equal((await call('/api/wb-rnp?project=droprise&from=2026-12-01&to=2026-12-02&window=8')).status,400);const r=await call('/api/wb-rnp?project=droprise&from=2026-12-01&to=2026-12-02');assert.equal(r.status,200);assert.deepEqual((await r.json()).days,{});
});
test('Сводка доступна по сессии, только для подключённых площадок и периода до 31 дня',async()=>{
 const path='/api/market-summary?from=2026-12-01&to=2026-12-02&';
 assert.equal((await call(path+'project=droprise&market=wb',undefined,{cookie:''})).status,401);
 for(const args of ['project=melori&market=ym','project=other&market=wb','project=droprise&market=other']){
  assert.equal((await call(path+args)).status,400);
 }
 assert.equal((await call('/api/market-summary?project=droprise&market=ym&from=2026-11-01&to=2026-12-02')).status,400);
 for(const [project,market] of [['droprise','wb'],['melori','wb'],['droprise','ym']]){
  const response=await call(path+'project='+project+'&market='+market);
  assert.equal(response.status,200);
  const {report}=await response.json();
  assert.equal(report.market,market);
  assert.equal(report.project,project);
  assert.deepEqual(Object.keys(report.days),['2026-12-01','2026-12-02']);
 }
});
test('ЯМ: Мелори и неизвестные проекты не получают данные Москвина; некорректные даты отклоняются',async()=>{
 for(const project of ['melori','other'])assert.equal((await call('/api/yandex-rnp?project='+project+'&from=2026-12-01&to=2026-12-02')).status,400);
 assert.equal((await call('/api/yandex-calculator-context?project=melori&code=05532')).status,400);assert.equal((await call('/api/yandex-rnp?project=droprise&from=2026-99-01&to=2026-99-02')).status,400);
 assert.equal((await call('/api/yandex-card-stock?project=melori&code=05532')).status,400);
 const stock=await call('/api/yandex-card-stock?project=droprise&code=05532');
 assert.equal(stock.status,200);assert.equal(await stock.json(),null);
});
test('Чужой origin и отсутствие CSRF запрещают запись',async()=>{
 const input={table:'jobs',operation:'upsert',row:{id:'a',data:{id:'a',title:'Тест'}}};
 assert.equal((await call('/api/data/query',input,{origin:'https://evil.test'})).status,403);
 assert.equal((await call('/api/data/query',input,{'x-csrf-token':''})).status,403);
});
test('Мелори и Дропрайс изолированы по таблицам, запись попадает в аудит и события',async()=>{
 await runQuery(pool,{table:'jobs',operation:'upsert',row:{id:'a',data:{id:'a',title:'Мелори'}}},'owner@example.test');
 await runQuery(pool,{table:'droprise_jobs',operation:'upsert',row:{id:'a',data:{id:'a',title:'Дропрайс'}}},'owner@example.test');
 const a=await runQuery(pool,{table:'jobs'},'test'),b=await runQuery(pool,{table:'droprise_jobs'},'test');assert.equal(a[0].data.title,'Мелори');assert.equal(b[0].data.title,'Дропрайс');
 const audit=await db.query('select actor,new_value from app_private.audit where table_name=$1',['jobs']);assert.equal(audit.rows[0].actor,'owner@example.test');assert.equal(audit.rows[0].new_value.data.title,'Мелори');
 const events=await changes(pool,'0');assert.equal(events.events.length,2);assert.equal(events.events[0].table,'jobs');
});
test('Конфликт версии сверки не перезаписывает данные',async()=>{
 await runQuery(pool,{table:'settings',operation:'insert',row:{key:'reconciliation:problem:1',value:{note:'Первое'}}},'test');
 const rows=await runQuery(pool,{table:'settings',operation:'update',row:{value:{note:'Старое'}},filters:[{column:'key',operator:'eq',value:'reconciliation:problem:1'},{column:'updated_at',operator:'eq',value:'2000-01-01T00:00:00Z'}]},'test');assert.equal(rows.length,0);
 assert.equal((await runQuery(pool,{table:'settings'},'test'))[0].value.note,'Первое');
});
test('Повторная запись тех же данных не создаёт события',async()=>{
 const count=async()=>Number((await db.query('select count(*) as n from app_private.events')).rows[0].n);const before=await count();
 await runQuery(pool,{table:'jobs',operation:'upsert',row:{id:'a',data:{id:'a',title:'Мелори'}}},'test');assert.equal(await count(),before);
});
test('Удаление распространяется другим клиентам',async()=>{
 await runQuery(pool,{table:'droprise_jobs',operation:'delete',filters:[{column:'id',operator:'eq',value:'a'}]},'test');const feed=await changes(pool,'0');assert.equal(feed.events.find(e=>e.table==='droprise_jobs').eventType,'DELETE');
});
test('Тестовое окружение не запускает Telegram и запрещает запись',async()=>{
 const readonly=createApp({pool,origin,serviceKey,readOnly:true,loadFunction:async()=>{throw Error('must not run')},logger:{error(){}}});
 const req=new Request(origin+'/api/data/query',{method:'POST',headers:{'content-type':'application/json',cookie,'x-csrf-token':csrf},body:JSON.stringify({table:'jobs',operation:'upsert',row:{id:'b',data:{}}})});assert.equal((await readonly(req)).status,503);
 assert.equal((await readonly(new Request(origin+'/functions/v1/tg-webhook',{method:'POST',body:'{}'}))).status,503);
});
test('Ручные категории ABC сохраняются по площадкам, доступны без истории и публикуют событие',async()=>{
 await db.exec(await readFile(new URL('../sql/011-product-abc-review.sql',import.meta.url),'utf8'));
 const productId='c54b9cea-d33f-4947-8c8d-fd90495a4e1f';
 await db.query('insert into public.products(id,data) values($1,$2)',[productId,JSON.stringify({name:'Товар без привязки'})]);
 const path='/api/product-abc/manual';
 const input={project:'melori',productId,market:'ym',category:'A'};
 assert.equal((await call(path,input,{'x-csrf-token':''})).status,403);
 assert.equal((await call(path,{...input,project:'droprise'})).status,404);
 assert.equal((await call(path,{...input,category:'D'})).status,400);
 const first=await call(path,input);
 assert.equal(first.status,200);
 const firstView=await first.json();
 assert.equal(firstView.markets.ym.rows[0].category,'A');
 assert.equal(firstView.markets.ym.rows[0].manual,true);
 assert.equal(firstView.markets.ym.groups.A.count,1);
 const repeat=await (await call(path,input)).json();
 assert.equal(repeat.revision,firstView.revision);
 assert.equal((await call(path,{...input,market:'wb',category:'B'})).status,200);
 const review=(await (await call('/api/product-abc?project=melori')).json()).markets;
 assert.equal(review.ym.rows[0].category,'A');
 assert.equal(review.wb.rows[0].category,'B');
 assert.equal(review.ozon.rows.length,0);
 const reset=await (await call(path,{...input,category:null})).json();
 assert.equal(reset.markets.ym.rows[0].category,null);
 assert.equal(reset.markets.wb.rows[0].category,'B');
 assert.deepEqual((await changes(pool,'0')).events.find(event=>event.table==='product_abc_review').new,{project:'melori'});
});
test('Отзыв доступа применяется к уже открытой сессии',async()=>{
 await db.query('delete from public.allowed_emails where email=$1',['owner@example.test']);assert.equal((await call('/api/data/query',{table:'jobs'})).status,401);
});
test('Восстановление пароля одноразовое и отзывает все сессии',async()=>{
 await db.query('insert into public.allowed_emails(email) values($1)',['owner@example.test']);
 let mail;const resetting=createApp({pool,origin,secure:false,serviceKey,sendMail:async m=>{mail=m;},loadFunction:async()=>{},logger:{error(){}}});
 const send=(path,body)=>resetting(new Request(origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await send('/api/auth/reset',{email:'owner@example.test'})).status,200);
 const token=new URL(mail.text.match(/https:\/\/\S+/)[0]).searchParams.get('reset');
 assert.equal((await send('/api/auth/reset/confirm',{token,password:'new-strong-password'})).status,200);
 assert.equal((await call('/api/data/query',{table:'jobs'})).status,401);
 assert.equal((await send('/api/auth/reset/confirm',{token,password:'other-strong-password'})).status,400);
 assert.equal((await send('/api/auth/login',{email:'owner@example.test',password:'new-strong-password'})).status,200);
});
