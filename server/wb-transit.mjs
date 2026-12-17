import {historyDay} from './history-policy.mjs';

// Только отчёт stockType="" по обеим схемам. Складские снимки сюда не попадают.
export async function transitHistory(pool,project,from,to){
 const {rows}=await pool.query(`select snapshot_day::text as day,captured_at as at,report
   from app_private.wb_transit_days where project=$1 and snapshot_day between $2 and $3`,[project,from,to]);
 return Object.fromEntries(rows.map(({day,at,report})=>[day,{at,...report}]));
}

export async function importTransit(pool){
 await pool.query(`create table if not exists app_private.wb_transit_days(
   project text not null, snapshot_day date not null, captured_at timestamptz not null,
   report jsonb not null, primary key(project,snapshot_day))`);
 await pool.query(`with reports as (
   select case when table_name='settings' then 'melori' else 'droprise' end project, v
   from app_private.audit cross join lateral (values(old_value->'value'),(new_value->'value')) t(v)
   where table_name in ('settings','droprise_settings') and row_key='wbWay'
   union all select 'melori',value from public.settings where key='wbWay'
   union all select 'droprise',value from public.droprise_settings where key='wbWay'
 ), dated as (
   select project,(v->>'updatedAt')::timestamptz captured_at,v->'transit' report from reports
   where v->>'v'='2' and jsonb_typeof(v#>'{transit,items}')='object'
    and v->>'updatedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$'
 ), daily as (
   select project,(captured_at at time zone 'Europe/Moscow')::date snapshot_day,captured_at,report from dated
 )
 insert into app_private.wb_transit_days as existing
 select distinct on(project,snapshot_day) project,snapshot_day,captured_at,report
 from daily order by project,snapshot_day,captured_at desc
 on conflict(project,snapshot_day) do update set report=excluded.report,captured_at=excluded.captured_at
 where existing.captured_at<excluded.captured_at`);
}

export async function captureTransit(pool,loadFunction,project,now=new Date()){
 const day=historyDay(now);
 const table=project==='melori'?'settings':'droprise_settings';
 const last=(await pool.query('select captured_at from app_private.wb_transit_days where project=$1 and snapshot_day=$2',[project,day])).rows[0];
 const threshold=Date.parse(day+'T20:45:00Z');
 if(last && Date.parse(last.captured_at)>=(now.getTime()>=threshold?threshold:now.getTime()-2*3600000))return;
 const keys=(await pool.query(`select key,value from public.${table} where key in ('wbApiKey','wbAdKey') order by key desc`)).rows;
 const run=await loadFunction('wb-stocks');
 for(const apiKey of new Set(keys.map(k=>k.value).filter(Boolean))){
   const response=await run(new Request('https://internal/functions/v1/wb-stocks',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey,transitOnly:true})}));
   if(!response.ok)continue;
   const data=await response.json();
   if(!data.transit?.items || historyDay(new Date(data.updatedAt))!==day)continue;
   await pool.query(`insert into app_private.wb_transit_days as existing(project,snapshot_day,captured_at,report)
    values ($1,$2,$3,$4) on conflict(project,snapshot_day) do update
    set report=excluded.report,captured_at=excluded.captured_at where existing.captured_at<excluded.captured_at`,
    [project,day,data.updatedAt,data.transit]);
   return;
 }
 throw Error('WB_TRANSIT_INCOMPLETE');
}

export function startTransit(pool,loadFunction){
 let running=false,ready=false;
 const tick=async()=>{
  if(running)return;
  running=true;
  try{
   if(!ready){await importTransit(pool);ready=true;}
   for(const project of ['melori','droprise']){
    try{await captureTransit(pool,loadFunction,project);}
    catch{console.error('wb_transit_capture_failed',project);}
   }
  }catch{console.error('wb_transit_import_failed');}
  finally{running=false;}
 };
 void tick();
 const timer=setInterval(tick,5*60000);
 timer.unref();
 return ()=>clearInterval(timer);
}
