import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {TABLES} from '../data.mjs';
export const EXPORT_TABLES=[...Object.keys(TABLES),'allowed_emails','telegram_blogger_requests'];
// Keep the importer self-contained: the production image ships server code and
// built assets, but deliberately omits the frontend source tree.
const stableJson=value=>JSON.stringify(value,(_key,item)=>{
 if(!item||typeof item!=='object'||Array.isArray(item))return item;
 return Object.keys(item).sort().reduce((sorted,key)=>{sorted[key]=item[key];return sorted;},Object.create(null));
});
export const digest=value=>createHash('sha256').update(stableJson(value)).digest('hex');
export async function importSnapshot(pool,snapshot,{expectedSource='ubfqwbdvrynbmydmcysp'}={}) {
 if(snapshot.format!==1||snapshot.source!==expectedSource||!snapshot.tables||!Array.isArray(snapshot.users))throw new Error('Некорректный снимок основной базы AllPlugs');
 if(Object.keys(snapshot.tables).length!==EXPORT_TABLES.length||EXPORT_TABLES.some(t=>!Array.isArray(snapshot.tables[t]))||Object.keys(snapshot.tables).some(t=>!EXPORT_TABLES.includes(t)))throw new Error('В снимке должен быть только согласованный набор таблиц');
 const client=await pool.connect();
 try {
  await client.query('BEGIN');
  // Только пустая цель. Повторная загрузка поверх работающего сервиса запрещена.
  for(const table of [...EXPORT_TABLES,'app_private.users']) {
   const full=table.includes('.')?table:'public.'+table;
   if(Number((await client.query(`select count(*) as n from ${full}`)).rows[0].n))throw new Error('Целевая база не пуста: '+table);
  }
  for(const table of EXPORT_TABLES) {
   const meta=TABLES[table];const cols=meta?[meta.key,meta.json,'updated_at']:table==='allowed_emails'?['email']:['id','actor','result','created_at'];
   for(const row of snapshot.tables[table]) {
    if(Object.keys(row).some(k=>!cols.includes(k)))throw new Error('Неизвестное поле '+table);
    await client.query(`insert into public.${table} (${cols.join(',')}) values (${cols.map((_,i)=>'$'+(i+1)).join(',')})`,cols.map(k=>k===meta?.json||k==='result'?JSON.stringify(row[k]):row[k]));
   }
  }
  for(const u of snapshot.users) {
   if(!u.id||!u.email||typeof u.password_hash!=='string'||(u.password_hash&&!/^\$2[aby]\$\d\d\$/.test(u.password_hash)))throw new Error('Неизвестный формат учётной записи');
   await client.query('insert into app_private.users(id,email,password_hash,disabled,created_at) values($1,$2,$3,$4,$5)',[u.id,u.email.toLowerCase(),u.password_hash,u.disabled===true,u.created_at]);
  }
  const report=[];
  for(const table of EXPORT_TABLES) {
   const expected=snapshot.tables[table].map(r=>{const c={...r};if(c.updated_at)c.updated_at=new Date(c.updated_at).toISOString();if(c.created_at)c.created_at=new Date(c.created_at).toISOString();return c;});
   const actual=(await client.query(`select * from public.${table}`)).rows.map(r=>{const c={...r};if(c.updated_at)c.updated_at=new Date(c.updated_at).toISOString();if(c.created_at)c.created_at=new Date(c.created_at).toISOString();return c;});
   const key=TABLES[table]?.key||(table==='allowed_emails'?'email':'id');
   const sorted=a=>a.sort((x,y)=>String(x[key]).localeCompare(String(y[key])));
   if(digest(sorted(expected))!==digest(sorted(actual)))throw new Error('Не совпадает содержимое таблицы '+table);
   report.push({table,rows:actual.length,sha256:digest(sorted(actual))});
  }
  const importedUsers=(await client.query('select id,email,password_hash,disabled from app_private.users order by id')).rows;
  const expectedUsers=snapshot.users.map(u=>({id:u.id,email:u.email.toLowerCase(),password_hash:u.password_hash,disabled:u.disabled===true})).sort((a,b)=>a.id.localeCompare(b.id));
  if(digest(importedUsers)!==digest(expectedUsers))throw new Error('Не совпадают учётные записи пользователей');
  await client.query('COMMIT');return report;
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
if(process.argv[1]===new URL(import.meta.url).pathname) {
 if(!process.env.DATABASE_URL||!process.argv[2])throw new Error('Нужны DATABASE_URL цели и путь к защищённому снимку');
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined});
 try {console.log(JSON.stringify(await importSnapshot(pool,JSON.parse(await readFile(process.argv[2],'utf8'))),null,2));}finally{await pool.end();}
}
