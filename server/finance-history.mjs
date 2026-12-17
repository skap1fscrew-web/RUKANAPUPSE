import {createHash} from 'node:crypto';
import {historyDay} from './history-policy.mjs';

export const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
export function calendar(from,to) {
  const days=[];
  for(let day=from;day<=to;day=shift(day,1)) days.push(day);
  return days;
}
const first=day=>day.slice(0,7)+'-01';
const prior=day=>first(shift(first(day),-1));
const next=day=>first(shift(first(day),32));
const hash=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex');

export async function registerSource(db,project,market,account,source) {
  const id=[project,market,account,source].join('/');
  await db.query(`insert into app_private.finance_sources(id,project,market,account,source)
    values ($1,$2,$3,$4,$5) on conflict do nothing`,[id,project,market,String(account),source]);
  return id;
}

// Сначала оперативные даты, затем просроченные месяцы и еженедельные проверки.
export async function financePlan(db,stream,now=new Date(),{current=false,buyouts=false,ym=false}={}) {
  const today=historyDay(now);
  const last=Number(today.slice(8))>=10?prior(today):prior(prior(today));
  const latest=(await db.query(`select max(month)::text as month from app_private.finance_months
    where stream=$1 and month<=$2`,[stream,last])).rows[0].month;
  for(let m=latest?next(latest):last;m<=last;m=next(m)) {
    await db.query(`insert into app_private.finance_months(stream,month,due_at)
      values ($1,$2,$3) on conflict do nothing`,[stream,m,shift(next(m),9)+'T00:00:00+03:00']);
  }
  const {rows}=await db.query(`select day::text,checked_at,issue,attempted_at from app_private.finance_days
    where stream=$1`,[stream]);
  const saved=new Map(rows.map(d=>[d.day,d]));
  const due=new Set();
  const consider=(day,threshold)=>{
    const row=saved.get(day);
    if(row?.issue) {
      const retry=day<shift(today,-90)?7*86400000:day<shift(today,-14)?86400000:7200000;
      if(now-new Date(row.attempted_at)<retry) return;
    }
    if(!row?.checked_at || row.issue || Date.parse(row.checked_at)<threshold) due.add(day);
  };
  if(current) consider(today,now.getTime()-(ym?3600000:7200000)+1);
  if(ym){
    // Буст, комиссии и доставка находятся в одном файле Маркета.
    const realization=stream.includes('/realization-');
    const recent=realization?prior(today):shift(today,-45);
    for(let d=shift(today,-1);d>='2026-09-01';d=shift(d,-1)){
      const hours=d<recent?24*7:realization?6:3;
      consider(d,now.getTime()-hours*3600000);
    }
  }
  const midnight=Date.parse(today+'T00:00:00+03:00');
  const weekly=midnight-6*86400000;
  const daily=buyouts?30:14;
  for(let i=1;i<=daily;i++) consider(shift(today,-i),midnight);
  const months=(await db.query(`select month::text,due_at from app_private.finance_months
    where stream=$1 order by month desc`,[stream])).rows;
  for(const {month,due_at} of months) {
    for(const day of calendar(month,shift(next(month),-1))) {
      if(!saved.get(day)?.checked_at || Date.parse(saved.get(day).checked_at)<Date.parse(due_at))
        consider(day,Date.parse(due_at));
    }
  }
  for(let i=daily+1;i<=90;i++) consider(shift(today,-i),weekly);
  const open=(await db.query(`select day::text from app_private.finance_payments
    where stream=$1 and received_on is null`,[stream])).rows;
  for(const {day} of open) consider(day,weekly);
  for(const {day,issue} of rows) if(issue) consider(day,weekly);
  const disputed=await db.query(`select month::text from app_private.finance_status
    where stream=$1 and status='discrepancy' and issues=0 and month<$2`,[stream,shift(today,-90)]);
  for(const {month} of disputed.rows)
    for(const day of calendar(month,shift(next(month),-1))) consider(day,weekly);
  return [...due].filter(day=>!ym || day>="2026-09-01");
}

// Один непрерывный диапазон без пропусков. Не запрашиваем соседние полные дни повторно.
export function batch(plan,limit) {
  const pending=new Set(plan);
  if(!pending.size) return null;
  let from=plan[0],to=from;
  for(let i=1;i<limit;i++) {
    if(pending.has(shift(from,-1))) from=shift(from,-1);
    else if(pending.has(shift(to,1))) to=shift(to,1);
    else break;
  }
  return {from,to};
}

export async function atomic(db,fn) {
  await db.query('begin');
  try {
    const result=await fn();
    await db.query('commit');
    return result;
  } catch(error) {
    await db.query('rollback');
    throw error;
  }
}

export function flagDay(db,stream,day,now,issue,candidate=null) {
  return db.query(`insert into app_private.finance_days(stream,day,attempted_at,issue,candidate)
    values ($1,$2,$3,$4,$5) on conflict(stream,day) do update set
    attempted_at=excluded.attempted_at,issue=excluded.issue,candidate=excluded.candidate`,
    [stream,day,now,issue,candidate]);
}

// operation = [идентификатор, статья, копейки, исходные поля для сравнения].
// Когда номера строки нет, порядковый номер внутри группы сохраняет повторные позиции.
export function snapshot(entries,{repeated=false}={}) {
  const operations=Object.create(null),lines=Object.create(null),counts=new Map();
  const rows=entries.map(([key,category,cents,data])=>{
    if(!key || !category || !Number.isSafeInteger(cents)) throw Error('FINANCE_ROW');
    return [String(key),category,cents,hash(data??null)];
  });
  rows.sort((a,b)=>a[3].localeCompare(b[3]));
  for(const [key,category,cents,digest] of rows) {
    const index=counts.get(key)??0;
    if(index && !repeated) throw Error('FINANCE_DUPLICATE');
    counts.set(key,index+1);
    const id=repeated?JSON.stringify([key,index]):key;
    operations[id]=[category,cents,digest];
    lines[category]=(lines[category]??0)+cents;
    if(!Number.isSafeInteger(lines[category])) throw Error('FINANCE_TOTAL');
  }
  return {operations,lines,digest:hash(operations)};
}

// Вызывается в той же транзакции, что и запись среза для Сводки и РНП.
export async function reconcileDay(db,stream,day,now,fresh,{previous,baseline,nonempty=false}={}) {
  const params=[stream,day,now];
  const old=(await db.query(`select revision,digest,operations,candidate,checked_at from app_private.finance_days
    where stream=$1 and day=$2 for update`,params.slice(0,2))).rows[0];
  const before=old?.operations??baseline?.operations;
  const after=fresh.operations;
  const removed=Object.keys(before??{}).filter(id=>!Object.hasOwn(after,id));
  // Единичное исчезновение требует повторного подтверждения. Полное обнуление
  // непустого дня никогда не принимаем за достоверное автоматически.
  if(((nonempty || removed.length) && !Object.keys(after).length) ||
      (removed.length && old?.candidate!==fresh.digest)) {
    await flagDay(db,...params,'missing_operations',fresh.digest);
    return false;
  }
  if(old?.digest===fresh.digest) {
    await db.query(`update app_private.finance_days set attempted_at=$3,checked_at=$3,
      issue=null,candidate=null where stream=$1 and day=$2`,params);
    return true;
  }
  const changed=!!(old?.revision || (baseline && baseline.digest!==fresh.digest));
  const {rows:[{revision}]}=await db.query(`insert into app_private.finance_days
    (stream,day,attempted_at,checked_at,revision,digest,operations,lines,recalculate)
    values ($1,$2,$3,$3,1,$4,$5,$6,$7) on conflict(stream,day) do update set
      checked_at=$3,attempted_at=$3,revision=finance_days.revision+1,issue=null,candidate=null,
      digest=excluded.digest,operations=excluded.operations,lines=excluded.lines,
      recalculate=finance_days.recalculate or excluded.recalculate returning revision`,
    [...params,fresh.digest,JSON.stringify(after),JSON.stringify(fresh.lines),changed && (stream.endsWith('/accruals')||stream.endsWith('/daily'))]);
  if(before && (old?.digest??baseline?.digest)===fresh.digest) return true;
  if(before || previous!=null) {
    const delta=before?{removed,added:[],changed:[]}:{initialImport:true};
    if(before) for(const id of Object.keys(after)) {
      if(!Object.hasOwn(before??{},id)) delta.added.push(id);
      else if(JSON.stringify(before[id])!==JSON.stringify(after[id])) delta.changed.push(id);
    }
    await db.query(`insert into app_private.finance_changes(stream,day,changed_at,revision,previous,delta)
      values($1,$2,$3,$4,$5,$6)`,[...params,revision,JSON.stringify(previous??before),JSON.stringify(delta)]);
    // Уже проверенный месяц пересматриваем целиком. В ходе текущего обхода
    // не сдвигаем границу при каждом изменении.
    if(old?.revision) await db.query(`update app_private.finance_months m set due_at=$3
      where stream=$1 and month=date_trunc('month',$2::date)::date and due_at<=$4
      and (select count(*) from app_private.finance_days d where d.stream=m.stream
        and day>=m.month and day<m.month+interval '1 month' and checked_at>=m.due_at)
        =(m.month+interval '1 month')::date-m.month`,[...params,old.checked_at]);
  }
  return true;
}

// Повторно считаем только окна, которых касается исправленная операция.
// Если за время расчёта пришла следующая версия, задача остаётся в очереди.
export async function recalculateFinance(db,project,market,today,refresh) {
  const {rows}=await db.query(`select stream,day::text,revision from app_private.finance_days d
    join app_private.finance_sources s on s.id=d.stream where s.project=$1 and s.market=$2
    and d.recalculate and d.issue is null order by day limit 28`,[project,market]);
  const affected=new Set();
  for(const {day} of rows) {
    for(const d of calendar(shift(day,market==='ozon'?1:0),shift(day,14)))
      if(d>='2026-12-01'&&d<=today)affected.add(d);
  }
  await refresh(affected);
  for(const {stream,day,revision} of rows)await db.query(`update app_private.finance_days set recalculate=false
    where stream=$1 and day=$2 and revision=$3`,[stream,day,revision]);
}
