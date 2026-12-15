import {historyDay} from './history-policy.mjs';
import {OZON_MOSKVIN} from './ozon-finance-summary.mjs';

const isoDay = date => date.toISOString().slice(0, 10);

export async function loadProductSalesHistory(pool, code, today = historyDay()) {
  const {project, accountId} = OZON_MOSKVIN;
  const month = new Date(today + 'T00:00:00Z');
  month.setUTCDate(1);
  const to = isoDay(new Date(month.getTime() - 86_400_000));
  month.setUTCMonth(month.getUTCMonth() - 6);
  const from = isoDay(month);
  const baseCode = code.split('_')[0];

  const [pilot, history, catalogue] = await Promise.all([
    pool.query(`
      select jsonb_path_query_array(p.payload, '$.daily[*].day') as days, (
        select coalesce(jsonb_agg(jsonb_build_object('day', item->>'day', 'sold', item->'sold')), '[]'::jsonb)
        from jsonb_array_elements(p.payload->'products') as item
        where split_part(item->>'code', '_', 1)=$3 and item->>'unmapped'='false'
      ) as sales
      from app_private.ozon_finance_pilots p
      join droprise_settings s on s.key='ozCfg' and s.value->>'clientId'=p.account_id
      where p.project=$1 and p.account_id=$2 and p.month=$4::date and p.payload->>'version'='1'
    `, [project, accountId, baseCode, OZON_MOSKVIN.from]),
    pool.query(`
      select h.accrual_day::text as day, h.payload->'items' ? $3 as mapped,
        h.payload->'items'->$3::text->'soldUnits' as sold
      from app_private.ozon_logistics_days h
      join droprise_settings s on s.key='ozCfg' and s.value->>'clientId'=$2
      where h.project=$1 and h.payload->>'accountId'=$2
        and h.payload->>'v' in ('3','4','5') and jsonb_typeof(h.payload->'items')='object'
        and h.accrual_day between $4::date and $5::date
    `, [project, accountId, baseCode, from, to]),
    pool.query(`
      select exists (
        select 1
        from (
          select snapshot.payload->'products' as products
          from app_private.stock_snapshots snapshot
          join droprise_settings s on s.key='ozCfg' and s.value->>'clientId'=snapshot.account_id
          where snapshot.project=$1 and snapshot.marketplace='ozon' and snapshot.account_id=$2
          order by snapshot.snapshot_day desc
          limit 1
        ) latest cross join lateral jsonb_array_elements(latest.products) as item
        where split_part(item->>'offer_id', '_', 1)=$3
      ) as mapped
    `, [project, accountId, baseCode]),
  ]);
  const october = pilot.rows[0];
  const knownProduct = catalogue.rows[0]?.mapped || october?.sales.length || history.rows.some(row => row.mapped);
  const days = {};
  if (!knownProduct) return {from, to, days};

  for (const {day, mapped, sold} of history.rows) {
    if (!mapped) days[day] = 0;
    else if (Number.isSafeInteger(sold) && sold >= 0) days[day] = sold;
  }
  // Закрытая финансовая сводка приоритетна, если день есть в обоих источниках.
  const invalidDays = new Set();
  for (const day of october?.days || []) {
    if (day >= from && day <= to) days[day] = 0;
  }
  for (const {day, sold} of october?.sales || []) {
    if (day < from || day > to || !Object.hasOwn(days, day)) continue;
    if (!Number.isSafeInteger(sold) || sold < 0) invalidDays.add(day);
    else days[day] += sold;
  }
  for (const day of invalidDays) delete days[day];
  return {from, to, days};
}
