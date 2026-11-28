import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {TABLES} from '../data.mjs';
import {EXPORT_TABLES,digest} from './import-snapshot.mjs';

const SOURCE='ubfqwbdvrynbmydmcysp';
const keyOf=table=>TABLES[table]?.key||(table==='allowed_emails'?'email':'id');
const columnsOf=table=>TABLES[table]?[TABLES[table].key,TABLES[table].json,'updated_at']:
 table==='allowed_emails'?['email']:['id','actor','result','created_at'];
const normalize=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>
 [key,(key==='updated_at'||key==='created_at')&&value?new Date(value).toISOString():value])));
const sorted=(rows,key)=>[...normalize(rows)].sort((a,b)=>String(a[key]).localeCompare(String(b[key])));
const userShape=users=>users.map(u=>({id:u.id,email:u.email.toLowerCase(),password_hash:u.password_hash,disabled:u.disabled===true})).sort((a,b)=>a.id.localeCompare(b.id));

function validate(snapshot) {
 if(snapshot?.format!==1||snapshot.source!==SOURCE||!snapshot.tables||!Array.isArray(snapshot.users))throw new Error('Некорректный снимок основной базы');
 if(Object.keys(snapshot.tables).length!==EXPORT_TABLES.length||EXPORT_TABLES.some(t=>!Array.isArray(snapshot.tables[t]))||Object.keys(snapshot.tables).some(t=>!EXPORT_TABLES.includes(t)))throw new Error('Некорректный набор таблиц');
 for(const table of EXPORT_TABLES) {
  const cols=columnsOf(table),key=keyOf(table),seen=new Set();
  for(const row of snapshot.tables[table]) {
   if(!row||typeof row!=='object'||Object.keys(row).some(k=>!cols.includes(k))||!row[key]||seen.has(String(row[key])))throw new Error('Некорректная строка '+table);
   seen.add(String(row[key]));
  }
 }
 const seen=new Set();
 for(const u of snapshot.users) {
  if(!u.id||!u.email||typeof u.password_hash!=='string'||(u.password_hash&&!/^\$2[aby]\$\d\d\$/.test(u.password_hash))||seen.has(u.id))throw new Error('Некорректная учётная запись');
  seen.add(u.id);
 }
}

export async function syncSnapshot(pool,before,after) {
 validate(before);validate(after);
 const client=await pool.connect();
 try {
  await client.query('BEGIN');
  await client.query('SET LOCAL lock_timeout = \'15s\'');
  await client.query('LOCK TABLE '+EXPORT_TABLES.map(t=>'public.'+t).join(', ')+' IN ACCESS EXCLUSIVE MODE');
  await client.query('LOCK TABLE app_private.users IN ACCESS EXCLUSIVE MODE');
  for(const table of EXPORT_TABLES) {
   const current=(await client.query(`SELECT * FROM public.${table}`)).rows;
   const key=keyOf(table);
   if(digest(sorted(current,key))!==digest(sorted(before.tables[table],key)))throw new Error('Цель изменилась после прошлого снимка: '+table);
  }
  const currentUsers=(await client.query('SELECT id,email,password_hash,disabled FROM app_private.users')).rows;
  if(digest(userShape(currentUsers))!==digest(userShape(before.users)))throw new Error('Учётные записи цели изменились после прошлого снимка');
  const report=[];
  for(const table of EXPORT_TABLES) {
   const key=keyOf(table),cols=columnsOf(table),old=new Map(before.tables[table].map(r=>[String(r[key]),r]));
   const next=new Map(after.tables[table].map(r=>[String(r[key]),r]));
   const changes={inserted:0,updated:0,deleted:0};
   for(const id of old.keys())if(!next.has(id)) {await client.query(`DELETE FROM public.${table} WHERE ${key}=$1`,[id]);changes.deleted++;}
   for(const [id,row] of next) {
    const prev=old.get(id);
    if(prev&&digest(sorted([prev],key))===digest(sorted([row],key)))continue;
    const values=cols.map(c=>c===TABLES[table]?.json||c==='result'?JSON.stringify(row[c]):row[c]);
    if(prev) {
     const changed=cols.filter(c=>c!==key),updates=changed.map((c,i)=>`${c}=$${i+2}`);
     await client.query(`UPDATE public.${table} SET ${updates.join(',')} WHERE ${key}=$1`,[id,...changed.map(c=>values[cols.indexOf(c)])]);
     changes.updated++;
    } else {
     await client.query(`INSERT INTO public.${table} (${cols.join(',')}) VALUES (${cols.map((_,i)=>'$'+(i+1)).join(',')})`,values);
     changes.inserted++;
    }
   }
   report.push({table,...changes});
  }
  const oldUsers=new Map(before.users.map(u=>[u.id,u])),nextUsers=new Map(after.users.map(u=>[u.id,u]));
  const users={inserted:0,updated:0,deleted:0};
  for(const id of oldUsers.keys())if(!nextUsers.has(id)){await client.query('DELETE FROM app_private.users WHERE id=$1',[id]);users.deleted++;}
  for(const [id,u] of nextUsers) {
   const prev=oldUsers.get(id);
   if(prev&&digest(userShape([prev]))===digest(userShape([u])))continue;
   if(prev){await client.query('UPDATE app_private.users SET email=$2,password_hash=$3,disabled=$4 WHERE id=$1',[id,u.email.toLowerCase(),u.password_hash,u.disabled===true]);users.updated++;}
   else{await client.query('INSERT INTO app_private.users(id,email,password_hash,disabled,created_at) VALUES($1,$2,$3,$4,$5)',[id,u.email.toLowerCase(),u.password_hash,u.disabled===true,u.created_at]);users.inserted++;}
  }
  for(const table of EXPORT_TABLES) {
   const key=keyOf(table),actual=(await client.query(`SELECT * FROM public.${table}`)).rows;
   if(digest(sorted(actual,key))!==digest(sorted(after.tables[table],key)))throw new Error('Контрольная сумма не совпала: '+table);
  }
  const verifiedUsers=(await client.query('SELECT id,email,password_hash,disabled FROM app_private.users')).rows;
  if(digest(userShape(verifiedUsers))!==digest(userShape(after.users)))throw new Error('Контрольная сумма пользователей не совпала');
  await client.query('COMMIT');
  return {tables:report,users};
 } catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}

if(process.argv[1]===new URL(import.meta.url).pathname) {
 if(process.env.APP_READ_ONLY!=='true'||!process.env.DATABASE_URL||!process.argv[2]||!process.argv[3])throw new Error('Нужны APP_READ_ONLY=true, DATABASE_URL, старый и новый снимки');
 const ssl=process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl,connectionTimeoutMillis:15000,statement_timeout:120000});
 try{console.log(JSON.stringify(await syncSnapshot(pool,JSON.parse(await readFile(process.argv[2],'utf8')),JSON.parse(await readFile(process.argv[3],'utf8')))));}
 finally{await pool.end();}
}
