import {loadInventoryCostHistory} from './inventory-cost.mjs';
import {moneyCents} from './logistics-history.mjs';
import {loadCostsBefore,unitCost} from './ozon-rnp-profit.mjs';

const saleKey = sale => JSON.stringify([sale.ref,sale.sku,sale.day]);
const postingKey = sale => JSON.stringify([sale.posting,sale.sku]);

async function earlierSales(pool,project,accountId,to,postings,source,readOnly) {
  if (!postings.length) return [];
  const [history,fixed,buyouts] = await Promise.all([pool.query(`
    select accrual_day::text as day, entry->>'accrual_id' as ref, entry->>'unit_number' as posting,
      product->>'sku' as sku, product->'commission'->'sale_amount' as amount
    from app_private.ozon_logistics_days history
    cross join lateral jsonb_array_elements(case when jsonb_typeof(history.payload->'accruals')='array'
      then history.payload->'accruals' else '[]'::jsonb end) entry
    cross join lateral jsonb_array_elements(case when jsonb_typeof(entry->'posting'->'products')='array'
      then entry->'posting'->'products' else '[]'::jsonb end) product
    where project=$1 and accrual_day <= $2::date and payload->>'accountId'=$3
      and payload->>'source'=$5 and entry->>'unit_number'=any($4::text[])
      and entry->>'date'=accrual_day::text and product->'commission'->'sale_amount' is not null
  `,[project,to,accountId,postings,source]),pool.query(`
    select sale_id as ref, sku, posting, sale_day::text as day
    from app_private.ozon_sale_costs
    where project=$1 and account_id=$2 and posting=any($3::text[]) and sale_day <= $4::date
  `,[project,accountId,postings,to]).catch(error=>{
    if (readOnly&&error.code==='42P01') return {rows:[]};
    throw error;
  }),pool.query(`
    select operation_day::text as day, 'buyout:' || (entry->>'posting') as ref,
      entry->>'posting' as posting, entry->>'sku' as sku
    from app_private.ozon_buyout_days
    cross join lateral jsonb_array_elements(entries) entry
    where project=$1 and account_id=$2 and operation_day <= $4::date
      and entry->>'posting'=any($3::text[]) and (entry->>'cents')::bigint>0
  `,[project,accountId,postings,to]).catch(error=>{
    if (error.code==='42P01') return {rows:[]};
    throw error;
  })]);
  return [...history.rows.filter(row=>{
    try { return row.ref&&row.sku&&moneyCents(row.amount)>0; }
    catch (error) { if (String(error.message).startsWith('LOGISTICS_')) return false; throw error; }
  }),...fixed.rows,...buyouts.rows];
}

async function savedCosts(pool,project,accountId,sales,readOnly) {
  if (!sales.length) return new Map();
  const ids = [...new Set(sales.map(row=>row.ref))];
  const {rows} = await pool.query(`
    select sale_id as ref, sku, sale_day::text as day, source_day::text as source_day,
      unit_cost::float8 as unit, approximate
    from app_private.ozon_sale_costs where project=$1 and account_id=$2 and sale_id=any($3::text[])
  `,[project,accountId,ids]).catch(error=>{
    if (readOnly&&error.code==='42P01') return {rows:[]};
    throw error;
  });
  return new Map(rows.map(row=>[saleKey(row),{day:row.source_day,unit:row.unit,approximate:row.approximate,fixed:row.source_day===row.day}]));
}

async function captureCosts(pool,project,accountId,sales,estimates,today) {
  const values = sales.filter(sale=>sale.day<today&&estimates.get(saleKey(sale))?.day===sale.day).map(sale=>{
    const cost=estimates.get(saleKey(sale));
    return {sale_id:sale.ref,sku:sale.sku,posting:sale.posting||null,sale_day:sale.day,
      source_day:cost.day,unit_cost:cost.unit,approximate:cost.approximate};
  });
  if (!values.length) return new Map();
  await pool.query(`
    insert into app_private.ozon_sale_costs as stored(project,account_id,sale_id,sku,posting,sale_day,source_day,unit_cost,approximate)
    select $1,$2,sale_id,sku,posting,sale_day,source_day,unit_cost,approximate
    from jsonb_to_recordset($3::jsonb) as row(sale_id text,sku text,posting text,sale_day date,source_day date,unit_cost numeric,approximate boolean)
    on conflict (project,account_id,sale_id,sku,sale_day) do update
      set source_day=excluded.source_day,unit_cost=excluded.unit_cost,approximate=excluded.approximate
      where stored.source_day<stored.sale_day and excluded.source_day=excluded.sale_day
  `,[project,accountId,JSON.stringify(values)]);
  return savedCosts(pool,project,accountId,sales,false);
}

async function estimateCosts(pool,project,sales,today) {
  if (!sales.length) return new Map();
  const from = sales.map(row=>row.day).sort()[0];
  const to = sales.map(row=>row.day).sort().at(-1);
  const history = (await loadInventoryCostHistory(pool,project,from,to)).days;
  const dates = Object.keys(history).sort().reverse();
  function findCost(sale) {
    for (const day of dates) {
      if (day>sale.day || day>=today) continue;
      const cost = unitCost(day,history[day],sale.code);
      if (cost) return cost;
    }
  }
  const dated = sales.map(sale=>[sale,findCost(sale)]);
  const missing = [...new Set(dated.filter(([,cost])=>!cost).map(([sale])=>sale.code))];
  const older = await loadCostsBefore(pool,project,missing,from);
  return new Map(dated.flatMap(([sale,current])=>{
    const cost=current??older.get(sale.code);
    return cost?[[saleKey(sale),{...cost,approximate:cost.approximate||cost.day!==sale.day||sale.day>=today}]]:[];
  }));
}

export async function resolveOzonJournalCosts(pool,project,accountId,days,{today,readOnly,source='/v1/finance/accrual/by-day'}) {
  const rows=days.flatMap(day=>day.sales);
  if (!rows.length) return;
  const localSales=rows.filter(sale=>sale.cents>0);
  const returns=rows.filter(row=>row.cents<0);
  const returnedPostings=[...new Set(returns.filter(row=>row.posting).map(row=>row.posting))];
  const to=returns.map(row=>row.day).sort().at(-1);
  const originals=new Map();
  for (const sale of [...await earlierSales(pool,project,accountId,to,returnedPostings,source,readOnly),...localSales]) {
    const key=postingKey(sale);
    const matches=originals.get(key)??new Map();
    matches.set(saleKey(sale),sale);
    originals.set(key,matches);
  }
  const returnOrigins=new Map();
  for (const row of returns) {
    const marketplaceBuyout = String(row.ref).startsWith('buyout:');
    const candidates=[...(originals.get(postingKey(row))?.values()??[])].filter(sale=>
      sale.day<=row.day && String(sale.ref).startsWith('buyout:')===marketplaceBuyout);
    returnOrigins.set(row,row.posting?candidates.map(sale=>({...sale,code:row.code})):[]);
  }
  const requested=new Map([...localSales,...[...returnOrigins.values()].flat()].map(sale=>[saleKey(sale),sale]));
  const sales=[...requested.values()].filter(sale=>sale.code);
  const fixed=await savedCosts(pool,project,accountId,sales,readOnly);
  const missing=sales.filter(sale=>!fixed.get(saleKey(sale))?.fixed);
  const estimates=await estimateCosts(pool,project,missing,today);
  const saved=readOnly?new Map():await captureCosts(pool,project,accountId,missing,estimates,today);
  const costOf=sale=>{
    const key=saleKey(sale);
    const stored=saved.get(key)??fixed.get(key);
    const current=estimates.get(key);
    if (stored?.fixed || current?.day!==sale.day) return stored??current;
    return current;
  };
  for (const row of rows) {
    row.costCents=null;
    if (!row.code || !row.units) {
      row.costStatus=row.code?'unknown-quantity':'unknown-sku';
      continue;
    }
    const candidates=row.cents>0?[row]:returnOrigins.get(row);
    if (!candidates.length) {
      row.costStatus=row.posting?'sale-not-found':'no-posting';
      continue;
    }
    const [origin]=candidates;
    const cost=costOf(origin);
    if (candidates.length>1&&!candidates.every(sale=>{
      const alternative=costOf(sale);
      return sale.day===origin.day&&cost&&alternative?.day===cost.day&&alternative.unit===cost.unit;
    })) {
      row.costStatus='ambiguous-sale';
      continue;
    }
    const cents=cost?Math.round(cost.unit*row.units*100):null;
    if (!Number.isSafeInteger(cents)) {
      row.saleDay=origin.day;
      row.costStatus='no-cost-snapshot';
      continue;
    }
    row.costCents=Math.sign(row.cents)*cents;
    row.unitCost=cost.unit;
    row.sourceDay=cost.day;
    row.saleDay=origin.day;
    row.fixed=cost.fixed===true;
    row.approximate=cost.approximate||!row.fixed;
    row.costStatus=cost.day===origin.day?'sale-day-snapshot':'earlier-snapshot';
  }
}
