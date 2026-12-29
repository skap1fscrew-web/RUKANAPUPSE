import {randomUUID} from 'node:crypto';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {secret,sha} from '../auth.mjs';

export async function issueGrant(db,{email,project,scopes,markets,days}) {
  const hasReport=scopes.some(s=>['summary','rnp','ads','stocks','calculator'].includes(s));
  if (scopes.includes('calculator')&&!['profit','costs','ads'].every(s=>scopes.includes(s)))throw Error('Для калькулятора нужны profit, costs, ads');
  if (!Number.isInteger(days) || days<1 || days>90 || !email || !['droprise','melori'].includes(project) ||
      hasReport!==Boolean(markets.length) ||
      (scopes.includes('profit') && !scopes.some(s=>s==='summary'||s==='rnp')))
    throw new Error('Проверьте проект, права, площадки и срок доступа');
  const id=randomUUID(),token='ap_read_'+secret();
  const result=await db.query(`
    insert into app_private.ai_read_grants(id,token_hash,user_id,project,scopes,markets,expires_at)
    select $1,$2,u.id,$3,$4,$5,now()+$6::integer*interval '1 day' from app_private.users u
    where u.email=lower($7) and not u.disabled and exists
      (select 1 from public.allowed_emails a where lower(a.email)=u.email)
    returning expires_at
  `,[id,sha(token),project,scopes,markets,days,email]);
  if (!result.rows.length) throw new Error('Нет действующего сотрудника');
  return {id,token,expiresAt:result.rows[0].expires_at};
}

export async function revokeGrant(db,id) {
  const result=await db.query('update app_private.ai_read_grants set revoked_at=now() where id=$1 and revoked_at is null returning id',[id]);
  return result.rows.length===1;
}

async function main([action,...args]) {
  if (!process.env.DATABASE_URL) throw new Error('Не задан DATABASE_URL');
  const ssl=process.env.PGSSL==='true'?{rejectUnauthorized:true,
    ...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl});
  await db.connect();
  try {
    if (action==='revoke' && args.length===1) {
      console.log(await revokeGrant(db,args[0])?'Доступ отозван':'Активный доступ не найден');
      return;
    }
    if (action!=='issue' || args.length!==6) throw new Error('Нужны issue email проект права площадки дни файл или revoke UUID');
    const [email,project,scopes,markets,days,path]=args;
    await db.query('BEGIN');
    const grant=await issueGrant(db,{email,project,scopes:scopes.split(','),
      markets:markets==='-'?[]:markets.split(','),days:Number(days)});
    await writeFile(path,grant.token,{mode:0o600,flag:'wx'});
    try { await db.query('COMMIT'); }
    catch (error) { await unlink(path); throw error; }
    console.log('Доступ',grant.id,'до',grant.expiresAt);
  } finally { await db.end(); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error=>{
    console.error(error.code?'Не удалось изменить доступ. Код '+error.code:error.message);
    process.exitCode=1;
  });
}
