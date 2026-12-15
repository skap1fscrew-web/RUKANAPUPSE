import {loadOzonBuyoutDays,separateBuyouts} from './ozon-buyout-history.mjs';
import accrualTypes from './ozon-accrual-types.json' with {type:'json'};
import {historyDay} from './history-policy.mjs';
import {moneyCents} from './logistics-history.mjs';
import {forEachOzonItemAccrual,loadOzonFinancePilot,OZON_MOSKVIN} from './ozon-finance-summary.mjs';
import {ozonIncomeTax,ozonIncomeTaxSettings,salesWithCoinvestment} from './ozon-rnp-tax.mjs';
import {loadOzonTaxSettings} from './tax-settings.mjs';

export const FINANCE_SOURCE = '/v1/finance/accrual/by-day';
const typeNames = new Map(Object.entries(accrualTypes).map(([id,name]) => [Number(id),name]));
const baseCode = value => String(value ?? '').split('_')[0];
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0,10) === date;

export function validOzonRnpAccrualRange(from,to) {
  return validDate(from) && validDate(to) && from <= to && Date.parse(to) - Date.parse(from) < 31 * 86400000;
}

export function catalogueIndex(products) {
  const links = new Map();
  for (const product of products) {
    const code = baseCode(product.offer_id);
    if (!code) continue;
    for (const sku of [product.sku, ...(product.sources || []).map(source => source.sku)]) {
      if (!sku) continue;
      const key = String(sku);
      links.set(key, links.has(key) && links.get(key) !== code ? null : code);
    }
  }
  return links;
}

function addLine(items, code, group, title, cents) {
  if (!code || !cents) return;
  const item = items.get(code) ?? {amountCents:0, lines:{}};
  const lines = item.lines[group] ??= {};
  lines[title] = (lines[title] || 0) + cents;
  item.amountCents += cents;
  items.set(code, item);
}

function addSale(item, cents, quantity) {
  const sales = item.sales ??= {cents:0, units:0};
  sales.cents = sales.cents == null || cents == null ? null : sales.cents + cents;
  const units = Number(quantity);
  sales.units = sales.units != null && Number.isSafeInteger(units) && units > 0 ? sales.units + units : null;
}

function addTaxSales(item, cents) {
  if (item.salesWithCoinvestmentCents !== null) {
    item.salesWithCoinvestmentCents = cents == null ? null : (item.salesWithCoinvestmentCents ?? 0) + cents;
  }
}

export function postingProducts(history) {
  const postings = new Map();
  for (const day of history) for (const row of day.accruals) {
    if (!row.unit_number || !row.posting?.products?.length) continue;
    const skus = postings.get(row.unit_number) ?? new Set();
    for (const product of row.posting.products) if (product.sku) skus.add(String(product.sku));
    postings.set(row.unit_number, skus);
  }
  return postings;
}

function financeDay(day, records, advertising, links, postings, sales) {
  const items = new Map();
  const seen = new Set();
  const notices = new Set();
  const unverifiedSales = new Set();
  const unverifiedTaxSales = new Set();
  let cpcInFinance = false;
  let compensationPending = false;
  let reconciliationNeeded = false;
  for (const row of records) {
    const id = String(row.accrual_id ?? '');
    if (row.date !== day || !id || seen.has(id)) {
      return {unavailable:'Не удалось сверить начисления за эту дату'};
    }
    seen.add(id);
    const type = Number(row.non_item_fee?.type_id);
    try {
      const expected = moneyCents(row.total_amount);
      if (row.non_item_fee) {
        if (type === 41 && expected) cpcInFinance = true;
        if (type === 25 && expected) {
          compensationPending = true;
          notices.add('Товарные компенсации ожидают разбивки по SKU.');
        }
        if (type === 92 && expected) {
          const skus = postings.get(row.unit_number);
          const code = skus?.size === 1 ? links.get(skus.values().next().value) : null;
          if (code) addLine(items, code, 'other', typeNames.get(type), expected);
          else notices.add('Жалобы покупателей без подтверждённой товарной привязки.');
        }
        if ([47,54,96].includes(type) && expected) notices.add('Часть услуг по продвижению или отзывам ожидает разбивки по SKU.');
        continue;
      }
      const parts = [];
      const actual = forEachOzonItemAccrual(row, typeNames, (...part) => parts.push(part));
      if (!parts.length) continue;
      if (actual !== expected) {
        reconciliationNeeded = true;
        for (const [sku, , , cents, , commission] of parts) {
          const code = links.get(String(sku));
          if (commission && cents) sales.push({posting:String(row.unit_number??''),sku:String(sku),cents});
        if (code && commission && cents > 0) unverifiedSales.add(code);
          if (code && commission && cents) unverifiedTaxSales.add(code);
        }
        continue;
      }
      for (const [sku, group, title, cents, quantity, commission] of parts) {
        const code = links.get(String(sku));
        if (!code && cents) reconciliationNeeded = true;
        addLine(items, code, group, title, cents);
        if (commission && cents) sales.push({posting:String(row.unit_number??''),sku:String(sku),cents});
        if (code && commission && cents > 0) addSale(items.get(code), cents, quantity);
        if (code && commission && cents) addTaxSales(items.get(code), salesWithCoinvestment(commission,cents));
      }
    } catch (error) {
      if (!String(error.message).startsWith('LOGISTICS_')) throw error;
      reconciliationNeeded = true;
    }
  }
  if (advertising) {
    for (const [sku, cents] of advertising) {
      const code = links.get(sku);
      if (!code && cents) reconciliationNeeded = true;
      addLine(items, code, 'advertising', 'Оплата за клик · Performance', -cents);
    }
  }
  const cpcPending = cpcInFinance && !advertising;
  if (cpcPending) {
    notices.add('Отчёт Performance с разбивкой оплаты за клик по SKU пока недоступен.');
  }
  if (reconciliationNeeded) notices.add('Часть начислений дня требует сверки или сопоставления по SKU.');
  for (const code of unverifiedSales) {
    if (items.has(code)) addSale(items.get(code), null, null);
  }
  for (const code of unverifiedTaxSales) {
    if (items.has(code)) addTaxSales(items.get(code), null);
  }
  return {items:Object.fromEntries(items), incomplete:cpcPending || reconciliationNeeded, taxIncomplete:compensationPending || reconciliationNeeded, notices:[...notices]};
}

function advertisingByDay(settings, accountId) {
  const reports = new Map();
  for (const {key,value} of settings) {
    const day = key.slice('ozAdDay:'.length);
    if (reports.has(day) || (value?.accountId != null && String(value.accountId) !== accountId)) continue;
    if (value?.complete !== true || value.scope !== 'SKU' || !value.bySku || typeof value.bySku !== 'object' || Array.isArray(value.bySku)) continue;
    const parts = Object.entries(value.bySku);
    if (!parts.every(([,rubles]) => typeof rubles === 'number' && rubles >= 0 && Number.isSafeInteger(Math.round(rubles * 100)))) continue;
    reports.set(day,parts.map(([sku,rubles]) => [sku,Math.round(rubles * 100)]));
  }
  return reports;
}

export async function loadOzonAdvertisingByDay(pool, table, accountId, from, to) {
  const {rows} = await pool.query(`
      select key,value from (
        select key,value,0 as priority from ${table}
        where key between 'ozAdDay:' || $1 and 'ozAdDay:' || $2
        union all
        select 'ozAdDay:' || meta.day, meta.info || jsonb_build_object('bySku', saved.value->'bySku'->meta.day),1
        from ${table} saved
        cross join lateral jsonb_each(coalesce(saved.value->'dayMeta','{}'::jsonb)) as meta(day, info)
        where saved.key='ozAd' and meta.day between $1 and $2
      ) reports order by priority
    `,[from,to]);
  return advertisingByDay(rows, accountId);
}

export async function loadOzonRnpAccruals(pool, project, from, to, today = historyDay()) {
  const table = project === 'droprise' ? 'droprise_settings' : 'settings';
  const config = (await pool.query(`
    select value->>'clientId' as account_id, nullif(value->>'perfId','') is not null as performance
    from ${table} where key='ozCfg'
  `)).rows[0];
  const accountId = config?.account_id;
  if (!accountId || from > today) return {days:{}, codes:[]};
  const until = to <= today ? to : today;
  const usePilot = project === OZON_MOSKVIN.project && accountId === OZON_MOSKVIN.accountId &&
    from <= OZON_MOSKVIN.to && until >= OZON_MOSKVIN.from;
  const [history, catalogue, reports, pilot, taxRates, buyouts] = await Promise.all([
    pool.query(`
      select accrual_day::text as day, updated_at, payload->'accruals' as accruals
      from app_private.ozon_logistics_days
      where project=$1 and accrual_day between $2::date and $3::date
        and payload->>'accountId'=$4 and payload->>'source'=$5
        and jsonb_typeof(payload->'accruals')='array'
    `,[project,from,until,accountId,FINANCE_SOURCE]),
    pool.query(`
      select payload->'products' as products from app_private.stock_snapshots
      where project=$1 and marketplace='ozon' and account_id=$2
      order by snapshot_day desc limit 1
    `,[project,accountId]),
    config.performance ? loadOzonAdvertisingByDay(pool,table,accountId,from,until) : new Map(),
    usePilot ? loadOzonFinancePilot(pool) : null,
    loadOzonTaxSettings(pool,project,accountId,from.slice(0,7),until.slice(0,7)),
    loadOzonBuyoutDays(pool,project,accountId,from,until),
  ]);

  const links = catalogueIndex(catalogue.rows[0]?.products ?? []);
  const adverts = reports;
  const postings = postingProducts(history.rows);
  const codes = new Set([...links.values()].filter(Boolean));
  const days = new Map(), sales = new Map();
  for (const {day,updated_at,accruals} of history.rows) {
    sales.set(day,[]);
    const totals = financeDay(day, accruals, adverts.get(day), links, postings, sales.get(day));
    days.set(day, {...totals, updatedAt:updated_at, preliminary:day === today});
  }
  if (pilot) {
    const pilotItems = new Map();
    for (const record of pilot.payload.products) {
      if (record.unmapped) continue;
      const code = baseCode(record.code);
      if (code) codes.add(code);
      if (record.day < from || record.day > until) continue;
      const items = pilotItems.get(record.day) ?? new Map();
      for (const [group,lines] of Object.entries(record.lines)) {
        if (group === 'buyout') continue;
        for (const [title,cents] of Object.entries(lines)) addLine(items, code, group, title, cents);
      }
      if (code && record.sold > 0) {
        const netCents = Object.values(record.lines.realization ?? {}).reduce((sum, cents) => sum + cents, 0);
        const salesCents = record.salesCents ?? (record.returned === 0 ? netCents : null);
        if (!items.has(code)) items.set(code,{amountCents:0,lines:{}});
        addSale(items.get(code), salesCents, record.sold);
      }
      if (code && (record.sold > 0 || record.returned > 0 || record.lines.compensation)) {
        if (!items.has(code)) items.set(code,{amountCents:0,lines:{}});
        addTaxSales(items.get(code), record.sold > 0 || record.returned > 0
          ? record.salesWithCoinvestmentCents : 0);
      }
      pilotItems.set(record.day, items);
    }
    for (const {day} of pilot.payload.daily) if (day >= from && day <= until) {
      sales.delete(day);
      days.set(day,{backfillIssue:pilot.payload.salesBackfill?.failed?.[day],items:Object.fromEntries(pilotItems.get(day) ?? []), updatedAt:pilot.loadedAt});
    }
  }
  for (const [day, report] of days) {
    if (report.unavailable) continue;
    const {unique,overlap}=separateBuyouts(sales.get(day)??[],buyouts.days.get(day)??[]);
    const items=new Map(Object.entries(report.items));
    if(overlap)report.incomplete=true;
    for(const entry of unique) {
      const code=baseCode(entry.offer)||links.get(entry.sku);
      if(!code){report.incomplete=true;continue;}
      codes.add(code);
      const returned=entry.cents<0;
      addLine(items,code,'buyout',returned?'Возвраты после выкупа':'Выкупы маркетплейсом',entry.cents);
      const item=items.get(code);
      addTaxSales(item,entry.cents);
      // Продажи покупателям и их прогноз выкупа считаются отдельно.
      item.buyoutUnits=(item.buyoutUnits??0)+(returned?-1:1)*entry.units;
    }
    report.items=Object.fromEntries(items);
    report.taxSettings = taxRates.get(day.slice(0,7)) ?? null;
    const calculation = ozonIncomeTaxSettings(report.taxSettings);
    if (!calculation) continue;
    for (const item of Object.values(report.items)) {
      item.tax = ozonIncomeTax(item,calculation);
    }
  }
  return {days:Object.fromEntries(days), codes:[...codes]};
}
