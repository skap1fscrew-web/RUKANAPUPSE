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

async function backfillBuyoutSellerPrices(connection,project,accountId,config,fetcher,logger) {
  const {rows} = await connection.query(`
    select operation_day::text as day,entries from app_private.ozon_buyout_days
    where project=$1 and account_id=$2 and exists (
      select 1 from jsonb_array_elements(entries) as entry(value) where not (entry.value ? 'beforeSppCents')
    )
    order by operation_day desc limit 14
  `,[project,accountId]);
  if (!rows.length) return;
  const to = rows[0].day;
  const days = rows.filter(row=>Date.parse(to)-Date.parse(row.day)<14*86400000);
  const reported = await fetchOzonBuyouts(config,days.at(-1).day,to,fetcher);
  const updates = enrichBuyoutSellerPrices(days,reported);
  let saved = 0;
  for (const {day,entries,updated} of updates) {
    const result = await connection.query(`
      update app_private.ozon_buyout_days set entries=$4::jsonb
      where project=$1 and account_id=$2 and operation_day=$3::date and entries=$5::jsonb
    `,[project,accountId,day,JSON.stringify(updated),JSON.stringify(entries)]);
    saved += result.rowCount;
  }
  if (saved) logger.info('ozon_buyout_seller_prices_saved',{project,days:saved});
  await delay(1200);
}

export async function loadOzonBuyoutDays(pool,project,accountId,from,to) {
  const result = await pool.query(`
    select operation_day::text as day,entries from app_private.ozon_buyout_days
    where project=$1 and account_id=$2 and operation_day between $3::date and $4::date
  `,[project,accountId,from,to]).catch(error=>{
    if (error.code === '42P01') return {rows:[]};
    throw error;
  });
  return new Map(result.rows.map(row=>[row.day,row.entries]));
}

async function syncProject(connection,project,today,retryAt,signal,logger) {
  const table = settings[project];
  const config = (await connection.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;
  if (!config?.clientId || !config.apiKey) return;
  const accountId = String(config.clientId);
  const fetcher = (url,options)=>fetch(url,{...options,signal:AbortSignal.any([options.signal,signal])});
  try {
    await backfillBuyoutSellerPrices(connection,project,accountId,config,fetcher,logger);
  } catch (error) {
    if (signal.aborted) return;
    const reason = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'ERROR';
    logger.error('ozon_buyout_seller_prices_failed',{project,reason});
    if (['LOGISTICS_HTTP_401','LOGISTICS_HTTP_403','LOGISTICS_HTTP_429'].includes(reason)) return;
  }
  const postponed = [...retryAt].filter(([,at])=>at>Date.now()).map(([day])=>day);
  const {rows:dates} = await connection.query(`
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
    where history.day >= '2025-01-01'::date and history.day < $3::date
      and not (history.day=any($4::date[]))
      and (saved.fetched_at is null or (history.day >= $3::date-14
        and (saved.fetched_at at time zone 'Europe/Moscow')::date < $3::date)
        or exists (select 1 from jsonb_array_elements(saved.entries) as entry(value)
          where not (entry.value ? 'beforeSppCents')))
    order by history.day desc
    limit 100
  `,[project,accountId,today,postponed]);
  let saved = 0;
  let rateLimited = false;
  for (const {day} of dates) {
    if (signal.aborted) break;
    try {
      const entries = await fetchOzonBuyoutDay(config,day,fetcher);
      const result = await connection.query(`
        insert into app_private.ozon_buyout_days(project,account_id,operation_day,entries)
        select $1,$2,$3,$4::jsonb
        where exists (select 1 from ${table} where key='ozCfg' and value->>'clientId'=$2)
        on conflict (project,account_id,operation_day) do update
          set entries=excluded.entries,fetched_at=excluded.fetched_at
      `,[project,accountId,day,JSON.stringify(entries)]);
      saved += result.rowCount;
      retryAt.delete(day);
      rateLimited = false;
    } catch (error) {
      if (signal.aborted) break;
      const reason = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'ERROR';
      logger.error('ozon_buyout_day_failed',{project,day,reason});
      retryAt.set(day,Date.now()+30*60000);
      if (['LOGISTICS_HTTP_401','LOGISTICS_HTTP_403'].includes(reason)) break;
      if (reason==='LOGISTICS_HTTP_429' && rateLimited) break;
      rateLimited = reason==='LOGISTICS_HTTP_429';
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
          await syncProject(connection,project,today,retries[project],controller.signal,logger);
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
