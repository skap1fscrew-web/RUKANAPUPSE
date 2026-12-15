import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {historyDay} from '../history-policy.mjs';
import {atomic} from '../finance-history.mjs';

const validDay=day=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&
 new Date(day).toISOString().slice(0,10)===day;
const text=value=>typeof value==='string' && value.trim() && value.length<=256;

export async function financeCommand(db,action,input={},now=new Date()) {
  const {stream,month,reference,lines,operation,day,cents,receivedOn}=input;
  if(action==='status')return (await db.query(`select stream,month::text,checked,required,issues,
    last_check,status,lines,control,reference from app_private.finance_status order by month desc,stream`)).rows;
  if(action==='payments')return (await db.query(`select stream,day::text,operation,expected_cents,
    received_on::text,evidence from app_private.finance_payments order by day desc`)).rows;
  if(!text(stream))throw Error('Не указан источник');
  if(action==='day') {
    if(!validDay(day))throw Error('Укажите день');
    return (await db.query(`select day::text,issue,checked_at,revision,lines,operations
      from app_private.finance_days where stream=$1 and day=$2`,[stream,day])).rows;
  }
  if(['control','recheck'].includes(action)) {
    if(!validDay(month+'-01') || month>=historyDay(now).slice(0,7))throw Error('Нужен завершённый месяц');
    if(action==='recheck') {
      await db.query(`insert into app_private.finance_months(stream,month,due_at)
        values ($1,$2,$3) on conflict(stream,month) do update set due_at=excluded.due_at`,[stream,month+'-01',now]);
      return 'Месяц поставлен на повторную сверку';
    }
    if(!text(reference)||!lines||typeof lines!=='object'||Array.isArray(lines)||
        Object.entries(lines).some(([k,v])=>!text(k)||!Number.isSafeInteger(v)))throw Error('Нужны номер документа и статьи в копейках');
    const totals=Object.fromEntries(Object.entries(lines).filter(([,n])=>n!==0));
    await db.query(`insert into app_private.finance_controls(stream,month,reference,lines,recorded_at)
      values ($1,$2,$3,$4,$5)`,[stream,month+'-01',reference,JSON.stringify(totals),now]);
    return 'Контрольный отчёт сохранён';
  }
  if(!['expect','receipt'].includes(action)||!validDay(day)||!text(operation)||
     !Number.isSafeInteger(cents)||cents<=0) throw Error('Проверьте действие, дату, номер операции и сумму в копейках');
  const params=[stream,day,operation,cents];
  const result=await db.query(`select operations->$3::text as item from app_private.finance_days
    where stream=$1 and day=$2 and issue is null for update`,params.slice(0,3));
  if(result.rows[0]?.item?.[1]!==cents)throw Error('Операция и сумма не подтверждены');
  if(action==='expect') {
    await db.query(`insert into app_private.finance_payments(stream,day,operation,expected_cents)
      values ($1,$2,$3,$4)`,params);
    return 'Ожидание оплаты сохранено';
  }
  if(!validDay(receivedOn)||receivedOn<day||receivedOn>historyDay(now)||!text(reference))
    throw Error('Нужны дата и уникальный номер строки выписки');
  const paid=await db.query(`update app_private.finance_payments set received_on=$5,evidence=$6
    where stream=$1 and day=$2 and operation=$3 and expected_cents=$4 and received_on is null
    returning operation`,[...params,receivedOn,reference]);
  if(!paid.rows.length)throw Error('Нет открытого ожидания на эту сумму');
  return 'Поступление привязано к операции';
}

async function main([action,path]) {
  if(!process.env.DATABASE_URL) throw Error('Не задан DATABASE_URL');
  if(process.env.APP_READ_ONLY==='true'&&!['status','payments','day'].includes(action))throw Error('Только чтение');
  const ssl=process.env.PGSSL==='true'?{rejectUnauthorized:true,
    ...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl});
  const input=path?JSON.parse(await readFile(path,'utf8')):{};
  await db.connect();
  try {
    console.log(JSON.stringify(await atomic(db,()=>financeCommand(db,action,input)),null,2));
  } finally {await db.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(e=>{
    console.error(e.code?'Ошибка операции '+e.code:e instanceof SyntaxError?'Ошибка JSON':e.message);
    process.exitCode=1;
  });
