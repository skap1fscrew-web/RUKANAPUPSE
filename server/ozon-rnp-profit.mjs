import {DIRECT_STOCK_FROM} from './direct-stock.mjs';
import {loadInventoryCostHistory} from './inventory-cost.mjs';

export function unitCost(day,snapshot,code) {
  const cost = snapshot?.items?.[code];
  if (!Number.isFinite(cost?.average) || cost.average < 0 || cost.reason) return null;
  return {day,unit:cost.average,approximate:cost.uncertain !== false || snapshot.uncertain !== false};
}

export async function loadCostsBefore(pool,project,codes,day) {
  if (!codes.length) return new Map();
  const table = project === 'droprise' ? 'droprise_settings' : 'settings';
  const {rows} = await pool.query(`
    select requested.code, prior.day, prior.item, prior.uncertain
    from unnest($1::text[]) as requested(code)
    cross join lateral (
      select value->>'day' as day, value->'items'->requested.code as item, value->'uncertain' as uncertain
      from ${table}
      where key >= 'inventoryCost:' and key < 'inventoryCost:' || $2
        and key = 'inventoryCost:' || (value->>'day')
        and value->'version' = '2'::jsonb
        and (key < 'inventoryCost:' || $3 or value->'direct' = 'true'::jsonb)
        and jsonb_typeof(value->'items'->requested.code->'average') = 'number'
        and value->'items'->requested.code->'average' >= '0'::jsonb
        and coalesce(value->'items'->requested.code->>'reason','') = ''
      order by key desc limit 1
    ) prior
  `,[codes,day,DIRECT_STOCK_FROM]);
  return new Map(rows.map(({code,day,item,uncertain}) => [code,unitCost(day,{items:{[code]:item},uncertain},code)]));
}

function costUnits(item,signedCosts) {
  if(signedCosts)return item.costUnits;
  const sold=item.sales?item.sales.units:0;
  if(!Number.isSafeInteger(sold)||sold<0)return null;
  return sold+(item.buyoutUnits??0);
}

function profitFor(item,report,cost,day,signedCosts) {
  if (signedCosts && item.incomplete) return {unavailable:'Часть операций по товару требует сверки'};
  const noConfirmedTax = item.tax == null;
  const hasTaxOperations = item.salesWithCoinvestmentCents !== undefined || item.sales ||
    item.lines.realization || (signedCosts ? item.returns : item.lines.compensation);
  if (noConfirmedTax && (hasTaxOperations || (!signedCosts && report.incomplete) || report.taxIncomplete)) {
    return {unavailable:'Нет подтверждённой суммы налога'};
  }
  const units = costUnits(item,signedCosts);
  if (!Number.isSafeInteger(units)) return {unavailable:'Нет подтверждённого количества продаж'};
  if (units !== 0 && !cost) return {unavailable:'Нет себестоимости за эту или более раннюю дату'};
  const taxCents = item.tax?.totalCents ?? 0;
  const costCents = units ? Math.sign(units) * Math.round(cost.unit * Math.abs(units) * 100) : 0;
  const totalCents = item.amountCents - taxCents - costCents;
  if (![item.amountCents,taxCents,costCents,totalCents].every(Number.isSafeInteger)) {
    return {unavailable:'Не удалось сверить суммы ЧП'};
  }
  return {
    totalCents,taxCents,costCents,units,cost:units && cost ? cost : null,
    roi:costCents > 0 ? totalCents / costCents : null,
    approximate:!!(report.preliminary || report.incomplete || report.taxIncomplete ||
      (signedCosts && (item.accrualsEstimated || item.returns > 0 || (item.tax && report.taxEstimated))) ||
      (units && (cost.approximate || cost.day !== day))),
  };
}

export async function addOzonRnpProfit(pool,project,from,to,result,{signedCosts=false} = {}) {
  const days = Object.entries(result.days).filter(([,report]) => !report.unavailable && Object.keys(report.items).length);
  if (!days.length) return result;
  const sales = days.flatMap(([day,report]) => Object.entries(report.items)
    .filter(([,item]) => item.tax && costUnits(item,signedCosts)).map(([code]) => [day,code]));
  const history = sales.length ? (await loadInventoryCostHistory(pool,project,from,to)).days : {};
  const datedCosts = Object.entries(history).sort(([a],[b]) => b.localeCompare(a));
  const availableCost = (day,code) => {
    for (const [costDay,snapshot] of datedCosts) {
      if (costDay > day) continue;
      const cost = unitCost(costDay,snapshot,code);
      if (cost) return cost;
    }
    return null;
  };
  const missing = [...new Set(sales.filter(([day,code]) => !availableCost(day,code)).map(([,code]) => code))];
  const earlierCosts = await loadCostsBefore(pool,project,missing,from);
  for (const [day,report] of days) {
    for (const [code,item] of Object.entries(report.items)) {
      item.profit = profitFor(item,report,availableCost(day,code) ?? earlierCosts.get(code),day,signedCosts);
    }
  }
  return result;
}
