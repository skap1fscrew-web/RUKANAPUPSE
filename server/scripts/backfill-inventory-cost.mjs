import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {calculateCostDay} from '../inventory-cost.mjs';
const args=process.argv.slice(2),refresh=args.includes('--refresh'),dryRun=args.includes('--dry-run');
const positional=args.filter(x=>!x.startsWith('--'));
const from=positional[0]||'2026-11-18',to=positional[1]||'2026-11-30';
const projects=positional[2]?[positional[2]]:['droprise','melori'];
if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||projects.some(x=>!['droprise','melori'].includes(x)))throw Error('Некорректный период или проект');
const ssl=process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl,max:2});
try{
 // От новых дат к старым: кэш приёмок можно безопасно переиспользовать только назад.
 for(let date=new Date(to+'T00:00:00Z');date>=new Date(from+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-1))for(const project of projects){
  const day=date.toISOString().slice(0,10),table=project==='melori'?'settings':'droprise_settings',key='inventoryCost:'+day;
  const before=(await pool.query(`select value from ${table} where key=$1`,[key])).rows[0]?.value;
  if(before?.calculationRevision===3||before&&!refresh)continue;
  console.log(JSON.stringify({project,day,status:'calculating',dryRun}));
  const payload=await calculateCostDay(pool,project,day,{persist:false,onProgress:progress=>console.log(JSON.stringify({project,day,status:'progress',...progress}))});
  const changed=Object.keys({...before?.items,...payload.items}).filter(code=>JSON.stringify(before?.items?.[code])!==JSON.stringify(payload.items[code]));
  const report={project,day,status:dryRun?'preview':'saved',changed:changed.length,calculated:Object.values(payload.items).filter(x=>x.average!=null).length,missing:Object.values(payload.items).filter(x=>x.reason).length,example:payload.items['05532']?{code:'05532',before:before?.items?.['05532']?.average,after:payload.items['05532'].average,quantity:payload.items['05532'].quantity}:undefined};
  if(!dryRun){
   const client=await pool.connect();
   try{
    await client.query('begin');
    const current=(await client.query(`select value from ${table} where key=$1 for update`,[key])).rows[0]?.value;
    if(JSON.stringify(current)!==JSON.stringify(before))throw Error('История изменилась во время расчёта; запись остановлена');
    await client.query("select set_config('app.actor','inventory-cost:waiting-fix',true)");
    // Триггер track_change сохраняет прежний и новый расчёт в закрытом журнале аудита.
    await client.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,[key,JSON.stringify(payload)]);
    await client.query('commit');
   }catch(error){await client.query('rollback');throw error;}finally{client.release();}
  }
  console.log(JSON.stringify(report));
 }
}finally{await pool.end();}
