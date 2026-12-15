import {atomic,financePlan,flagDay,reconcileDay,registerSource,snapshot} from './finance-history.mjs';
import {taxEntities} from './tax-entities.mjs';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {historyDay} from './history-policy.mjs';
import {fetchOzonFinanceSource,moneyCents} from './logistics-history.mjs';
import {ozonSellerTotalCents} from './ozon-finance-summary.mjs';

const source = '/v1/finance/products/buyout';
const settings = {droprise:'droprise_settings',melori:'settings'};
const advisoryLock = 74380937;

async function fetchOzonBuyouts(config,from,to,fetcher) {
  const report = await fetchOzonFinanceSource(config,source,{date_from:from,date_to:to},fetcher);
  if (!Array.isArray(report.products)) throw new Error('BUYOUT_RESPONSE');
  return report.products.map(row=>{
    const posting = String(row.posting_number ?? '').trim();
    const sku = String(row.sku ?? '');
    const units = Math.abs(row.quantity);
    const cents = moneyCents({amount:row.amount,currency:'RUB'});
    if (!posting || !/^\d+$/.test(sku) || !Number.isSafeInteger(row.quantity) || units < 1 ||
        (row.quantity < 0 && cents > 0)) throw new Error('BUYOUT_ENTRY');
    const beforeSppCents = ozonSellerTotalCents({amount:row.seller_price_per_instance,currency:'RUB'},cents,units);
    return {posting,sku,offer:String(row.offer_id ?? '').trim(),name:String(row.name ?? ''),units,cents,beforeSppCents};
  }).filter(row=>row.cents !== 0);
}

export function fetchOzonBuyoutDay(config,day,fetcher=fetch) {
  return fetchOzonBuyouts(config,day,day,fetcher);
}

const saleKey = sale => JSON.stringify([sale.posting,sale.sku,Math.sign(sale.cents)]);
export function separateBuyouts(sales,entries) {
  const sold=new Set(sales.filter(s=>s.posting&&s.sku).map(saleKey));
  const unique=entries.filter(row=>!sold.has(saleKey(row)));
  return {unique,overlap:unique.length!==entries.length};
}

const buyoutKey = entry => JSON.stringify([entry.posting,entry.sku,entry.units,entry.cents]);

export function enrichBuyoutSellerPrices(days,reported) {
  const prices = new Map();
  for (const entry of reported) {
    const key = buyoutKey(entry);
    prices.set(key,prices.has(key)&&prices.get(key)!==entry.beforeSppCents?null:entry.beforeSppCents);
  }
  const updates = [];
  for (const {day,entries} of days) {
    const updated = entries.map(entry=>{
      if (Object.hasOwn(entry,'beforeSppCents')) return entry;
      const beforeSppCents = prices.get(buyoutKey(entry));
      return Number.isSafeInteger(beforeSppCents)?{...entry,beforeSppCents}:entry;
    });
    if (updated.some((entry,index)=>entry!==entries[index])) updates.push({day,entries,updated});
  }
  return updates;
}

function buyoutSnapshot(entries) {
  return snapshot(entries.map(row=>[row.posting+'/'+row.sku,'buyout',row.cents,row]),{repeated:true});
}

const monthlyMatch = `finance.project=saved.project and finance.accrual_day=saved.operation_day
  and finance.payload->>'accountId'=saved.account_id
  and finance.payload->'buyoutReconciliation'->>'method'='monthly-posting-sku-quantity'
  and (finance.payload->'buyoutReconciliation'->>'fetchedAt')::timestamptz=saved.fetched_at`;

export async function loadOzonBuyoutDays(pool,project,accountId,from,to) {
  const result = await pool.query(`
    select operation_day::text as day,entries,finance.accrual_day is not null as monthly
    from app_private.ozon_buyout_days saved
    left join app_private.ozon_logistics_days finance on ${monthlyMatch}
    where saved.project=$1 and account_id=$2 and operation_day between $3::date and $4::date
    order by operation_day
  `,[project,accountId,from,to]).catch(error=>{
    if (error.code === '42P01') return {rows:[]};
    throw error;
  });
  return {days:new Map(result.rows.map(row=>[row.day,row.entries])),
    monthlyDays:result.rows.filter(row=>row.monthly).map(row=>row.day)};
}

export async function syncBuyoutProject(connection,project,today,retryAt,signal,logger,now=new Date()) {
  const table = settings[project];
  const config = (await connection.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;
  if (!config?.clientId || !config.apiKey) return;
  const accountId = String(config.clientId);
  const quotaKey='limit:'+accountId;
  if (retryAt.get(quotaKey)>Date.now()) return;
  retryAt.delete(quotaKey);
  const pause = error=>retryAt.set(quotaKey,Date.now()+(error.retryAfterMs||5*60000));
  const fetcher = (url,options)=>fetch(url,{...options,signal:AbortSignal.any([options.signal,signal])});
  if(taxEntities.find(e=>e.ozon?.project===project)?.ozon.accountId!==accountId) throw Error('BUYOUT_ACCOUNT');
  const stream=await registerSource(connection,project,'ozon',accountId,'buyouts');
  const planned=await financePlan(connection,stream,now,{buyouts:true});
  const postponed = [...retryAt].filter(([key,at])=>!key.startsWith('limit:')&&at>Date.now()).map(([day])=>day);
  const {rows:gaps} = await connection.query(`
    with history as (
      select accrual_day as day from app_private.ozon_logistics_days
      where project=$1 and payload->>'accountId'=$2 and payload->>'source'='/v1/finance/accrual/by-day'
      union
      select archived.day::date from app_private.ozon_finance_pilots
      cross join lateral jsonb_to_recordset(payload->'daily') as archived(day text)
      where project=$1 and account_id=$2
    )
    select history.day::text as day
    from history
    left join app_private.ozon_buyout_days saved
      on saved.project=$1 and saved.account_id=$2 and saved.operation_day=history.day
    left join app_private.ozon_logistics_days finance on ${monthlyMatch}
    where history.day >= '2025-01-01'::date and history.day < $3::date-90
      and not (history.day=any($4::date[]))
      and not exists(select 1 from app_private.finance_days d where d.stream=$5
        and d.day=history.day and d.attempted_at>$6::timestamptz-interval '7 days')
      and (saved.fetched_at is null or finance.accrual_day is not null
        or exists (select 1 from jsonb_array_elements(saved.entries) as entry(value)
          where not (entry.value ? 'beforeSppCents')))
    order by (saved.fetched_at is null) desc, (finance.accrual_day is not null) desc, history.day desc
    limit 5
  `,[project,accountId,today,postponed,stream,now]);
  const dates=[...new Set([...planned,...gaps.map(x=>x.day)])].filter(d=>!postponed.includes(d));
  let saved = 0;
  for (const day of dates.slice(0,15)) {
    if (signal.aborted) break;
    try {
      const entries = await fetchOzonBuyoutDay(config,day,fetcher);
      await atomic(connection,async()=>{
        const previous=(await connection.query(`select entries from app_private.ozon_buyout_days
          where project=$1 and account_id=$2 and operation_day=$3 for update`,[project,accountId,day])).rows[0]?.entries;
        if(!await reconcileDay(connection,stream,day,now,buyoutSnapshot(entries),
          {previous,baseline:previous&&buyoutSnapshot(previous)})) return;
        const result = await connection.query(`
          insert into app_private.ozon_buyout_days(project,account_id,operation_day,entries)
          select $1,$2,$3,$4::jsonb
          where exists (select 1 from ${table} where key='ozCfg' and value->>'clientId'=$2)
          on conflict (project,account_id,operation_day) do update
            set entries=excluded.entries,fetched_at=excluded.fetched_at
        `,[project,accountId,day,JSON.stringify(entries)]);
        if (!result.rowCount) throw Error('BUYOUT_ACCOUNT_CHANGED');
        saved += result.rowCount;
      });
      retryAt.delete(day);
    } catch (error) {
      if (signal.aborted) break;
      const reason = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'ERROR';
      await flagDay(connection,stream,day,now,reason);
      logger.error('ozon_buyout_day_failed',{project,day,reason});
      if (reason==='LOGISTICS_HTTP_429') {
        pause(error);
        break;
      }
      retryAt.set(day,Date.now()+30*60000);
      if (['LOGISTICS_HTTP_401','LOGISTICS_HTTP_403'].includes(reason)) break;
    }
    if (!signal.aborted) await delay(1200,undefined,{signal}).catch(()=>{});
  }
  if (saved) logger.info('ozon_buyout_days_saved',{project,days:saved});
}

export async function startOzonBuyoutHistory(pool,{enabled=true,logger=console}={}) {
  if (!enabled) return ()=>{};
  await pool.query(await readFile(new URL('./sql/010-ozon-buyout-days.sql',import.meta.url),'utf8'));
  const controller = new AbortController();
  const retries = {droprise:new Map(),melori:new Map()};
  let running = false;
  const tick = async()=>{
    if (running || controller.signal.aborted) return;
    running = true;
    let connection;
    try {
      connection = await pool.connect();
      if (!(await connection.query('select pg_try_advisory_lock($1) as locked',[advisoryLock])).rows[0].locked) return;
      try {
        const today = historyDay();
        for (const project of Object.keys(settings)) {
          try {await syncBuyoutProject(connection,project,today,retries[project],controller.signal,logger);}
          catch {logger.error('ozon_buyout_project_failed',{project});}
        }
      } finally {await connection.query('select pg_advisory_unlock($1)',[advisoryLock]);}
    } catch {
      if (!controller.signal.aborted) logger.error('ozon_buyout_history_failed');
    } finally {connection?.release();running=false;}
  };
  void tick();
  const timer = setInterval(()=>void tick(),5*60000);
  timer.unref();
  return ()=>{clearInterval(timer);controller.abort();};
}
