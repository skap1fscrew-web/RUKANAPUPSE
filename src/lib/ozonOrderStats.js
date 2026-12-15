import {sellerAmount} from "../../server/ozon-order-amount.mjs";

export const ORDER_PREVIEW_LIMIT=10;

const valid = n => Number.isSafeInteger(n) && n >= 0;

function orderLines(snapshot,day,accountId,gross) {
  // complete относится к цене покупателя. Для количества достаточно закрытого списка отправлений.
  if (!snapshot || snapshot.version !== 1 || snapshot.day !== day ||
      snapshot.accountId !== String(accountId)) return null;
  const items = gross ? snapshot.summaryOrders : snapshot.items;
  if (!items || typeof items !== "object" || Array.isArray(items)) return null;
  const lines = Object.entries(items);
  return lines.every(([code,item]) => code && valid(item?.units) &&
    (!gross || (valid(item.cancelledUnits) && item.cancelledUnits<=item.units))) ? lines : null;
}

function addAmount(previous,amount) {
  return previous !== null && valid(amount) && valid(previous+amount) ? previous+amount : null;
}

export function addOrderedProduct(products,code,units,cents,day,rnpUnits) {
  const prior = products.get(code) ?? {units:0,cents:0,gaps:[]};
  if (!valid(cents)) {
    const gap={day,units};
    if (valid(rnpUnits)&&rnpUnits!==units) gap.rnpUnits=rnpUnits;
    prior.gaps.push(gap);
  }
  products.set(code,{units:prior.units+units,cents:addAmount(prior.cents,cents),gaps:prior.gaps});
}

function totals(days,key) {
  const values = days.map(row => row[key]).filter(valid);
  const amounts = days.map(row => row[key+"Cents"]).filter(valid);
  const sum = numbers => numbers.length ? numbers.reduce((a,b) => a+b,0) : null;
  return {count:values.length, units:sum(values), pricedDays:amounts.length, cents:sum(amounts)};
}

export function ozonOrderStats(report,snapshots,{code="",codes,itemsOnly=false,ozData,includeCancelled=true}={}) {
  const selected = offer => codes?.size ? codes.has(offer) : !code || offer === code;
  const account = ozData?.accountId ?? ozData?.clientId;
  const metrics = account == null || String(account) === String(report.accountId) ? ozData?.dailyProducts : null;
  const missing = new Set(report.missingDays);
  for (const row of report.rows) if (row.unconfirmedTax) missing.add(row.day);
  const daily = new Map(), products = new Map();
  // Не складываем старые дни без отмен с обновлёнными днями за один период.
  const gross = includeCancelled && Object.entries(snapshots??{}).some(([day,snapshot]) =>
    day>=report.from && day<=report.to && snapshot?.day===day && snapshot.version===1 &&
    snapshot.accountId===String(report.accountId) && snapshot.summaryOrders);
  let cancelledUnits=0;
  for (let t=Date.parse(report.from); t<=Date.parse(report.to); t+=86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    const lines = orderLines(snapshots?.[day],day,report.accountId,gross);
    let orders = lines ? 0 : null;
    let ordersCents = orders;
    for (const [offer,item] of lines ?? []) {
      const {units} = item;
      if (!units || !selected(offer)) continue;
      orders += units;
      if (gross) cancelledUnits+=item.cancelledUnits;
      const metric = gross ? null : metrics?.[day]?.[offer];
      const cents = sellerAmount(item,metric);
      ordersCents = addAmount(ordersCents,cents);
      addOrderedProduct(products,offer,units,cents,day,metric?.orders);
    }
    const sales = missing.has(day) ? null : 0;
    daily.set(day,{day,orders,ordersCents,sales,salesCents:sales});
  }
  // Журнал сохраняет все продажи, в том числе без известной себестоимости.
  for (const sale of report.costParts) {
    const row = daily.get(sale.day);
    if (row?.sales == null || !selected(sale.code) || (itemsOnly && !sale.code)) continue;
    if (sale.kind === "buyout" || sale.kind === "buyoutReturn") continue;
    if (!sale.archive && sale.cents <= 0) continue;
    const units = sale.archive ? sale.sold : sale.units;
    if (units === 0 && sale.archive) continue;
    row.sales = valid(units) ? row.sales+units : null;
    // В архиве при возвратах есть только нетто. В обычных строках сумма уже за все единицы.
    const netOnly = sale.archive && sale.returned > 0;
    row.salesCents = addAmount(row.salesCents,row.sales == null || netOnly ? null : sale.beforeSppCents);
  }
  const result=orderStats([...daily.values()],products);
  if (gross) result.orders.cancelledUnits=cancelledUnits;
  return result;
}

function rankProducts(products,key) {
  const ranked = [...products].map(([code,item]) => ({code,[key]:item[key]}))
    .sort((a,b) => (b[key]??-1)-(a[key]??-1) || a.code.localeCompare(b.code,"ru"));
  const remaining = ranked.slice(ORDER_PREVIEW_LIMIT);
  return {top:ranked.slice(0,ORDER_PREVIEW_LIMIT),remaining,
    other:remaining.reduce((sum,item) => addAmount(sum,item[key]),0)};
}

export function orderStats(days,products) {
  const byAmount = rankProducts(products,"cents");
  byAmount.gaps = [...products].filter(([,item])=>item.cents==null).map(([code,item])=>({code,days:item.gaps}));
  byAmount.unpriced = byAmount.gaps.length;
  return {days,orders:totals(days,"orders"),sales:totals(days,"sales"),
    ...rankProducts(products,"units"),byAmount};
}
