import {runQuery,tableMeta,ApiError} from './data.mjs';
import {loadBloggerProductCost} from './telegram-blogger-cost.mjs';
// Узкий внутренний адаптер для уже проверенных обработчиков Telegram.
export async function legacyRest(pool,request) {
 const url=new URL(request.url),name=decodeURIComponent(url.pathname.slice('/rest/v1/'.length));
 if(name==='rpc/telegram_blogger_cost') {
  if(request.method!=='GET')throw new ApiError(405,'Метод недоступен');
  const product=url.searchParams.get('product');
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(product ?? ''))throw new ApiError(400,'Выберите товар');
  return Response.json(await loadBloggerProductCost(pool,product));
 }
 if(name==='rpc/save_telegram_blogger') {
  if(request.method!=='POST')throw new ApiError(405,'Метод недоступен');
  const b=await request.json();const c=await pool.connect();
  try {
   await c.query('begin');
   await c.query("select set_config('app.actor',$1,true)",['telegram:'+String(b.p_actor)]);
   let alreadySaved=false;
   const notify=Number.isSafeInteger(b.p_notify_chat)&&b.p_notify_chat>0;
   if(b.p_notify===true||notify||b.p_entry?.prod===null){
    // Используем тот же ключ блокировки, что и функция сохранения.
    await c.query('select pg_advisory_xact_lock(hashtextextended(($1::uuid)::text,0))',[b.p_request]);
    alreadySaved=(await c.query('select 1 from public.telegram_blogger_requests where id=$1',[b.p_request])).rows.length>0;
   }
   const entry=b.p_entry?.prod===null&&!alreadySaved
    ? {...b.p_entry,prod:(await loadBloggerProductCost(c,b.p_product)).value}
    : b.p_entry;
   const {rows}=await c.query('select public.save_telegram_blogger($1,$2,$3,$4,$5,$6) as result',
    [b.p_actor,b.p_request,b.p_product,b.p_date,JSON.stringify(entry),JSON.stringify(b.p_blogger)]);
   if(notify&&!alreadySaved){
    await c.query("update public.telegram_blogger_requests set result=result||jsonb_build_object('delivery',jsonb_build_object('chatId',$2::bigint)) where id=$1",
     [b.p_request,b.p_notify_chat]);
   }
   await c.query('commit');
   const {delivery,...result}=rows[0].result;
   return Response.json(b.p_notify===true?{...result,notify:!alreadySaved}:result);
  }
  catch(e){await c.query('rollback');throw e;}finally{c.release();}
 }
 tableMeta(name,true);
 const input={table:name,operation:request.method==='GET'?'select':request.method==='PATCH'?'update':request.method==='POST'?(request.headers.get('prefer')?.includes('merge-duplicates')?'upsert':'insert'):null,filters:[],limit:Number(url.searchParams.get('limit')||1000),offset:Number(url.searchParams.get('offset')||0)};
 if(!input.operation)throw new ApiError(405,'Метод недоступен');
 for(const [column,raw] of url.searchParams) {
  if(['select','order','limit','offset','on_conflict'].includes(column))continue;
  const i=raw.indexOf('.');input.filters.push({column,operator:raw.slice(0,i),value:raw.slice(i+1)});
 }
 const select=url.searchParams.get('select');
 const projections=select?.includes('->')?select.split(','):null;
 if(projections) {
  for(const p of projections)if(!/^(id|[a-zA-Z]+:data->[a-zA-Z]+)$/.test(p))throw new ApiError(400,'Недопустимая проекция');
  input.select='id,data';
 }else if(select)input.select=select;
 if(request.method!=='GET')input.row=await request.json();
 let rows=await runQuery(pool,input,'telegram',true);
 if(projections)rows=rows.map(r=>Object.fromEntries(projections.map(p=>{const [alias,path]=p.split(':');return [alias,path?r.data?.[path.slice(6)]??null:r[alias]];})));
 return Response.json(rows);
}
