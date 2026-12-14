export const ORDER_PREVIEW_LIMIT=10;

const valid = n => Number.isSafeInteger(n) && n >= 0;

function orderLines(snapshot,day,accountId) {
  // complete относится к цене покупателя. Для количества достаточно закрытого списка отправлений.
  if (!snapshot || snapshot.version !== 1 || snapshot.day !== day ||
      snapshot.accountId !== String(accountId) || !snapshot.items || typeof snapshot.items !== "object" ||
      Array.isArray(snapshot.items)) return null;
  const lines = Object.entries(snapshot.items);
  return lines.every(([code,item]) => code && valid(item?.units)) ? lines : null;
}

// В старых снимках sumCents — цена покупателя. Для них сверяем сумму продавца с РНП этого проекта.
function sellerAmount(item,metric) {
  if (Object.hasOwn(item,"sellerSumCents")) return item.sellerSumCents;
  if (metric?.orders !== item.units || !Number.isFinite(metric.orderSum) || metric.orderSum <= 0) return null;
  return Math.round(metric.orderSum*100);
}

function addAmount(previous,amount) {
  return previous !== null && valid(amount) && valid(previous+amount) ? previous+amount : null;
}

export function addOrderedProduct(products,code,units,cents) {
  const prior = products.get(code) ?? {units:0,cents:0};
  products.set(code,{units:prior.units+units,cents:addAmount(prior.cents,cents)});
}

function totals(days,key) {
  const values = days.map(row => row[key]).filter(valid);
  const amounts = days.map(row => row[key+"Cents"]).filter(valid);
  const sum = numbers => numbers.length ? numbers.reduce((a,b) => a+b,0) : null;
  return {count:values.length, units:sum(values), pricedDays:amounts.length, cents:sum(amounts)};
}

export function ozonOrderStats(report,snapshots,{code="",codes,itemsOnly=false,ozData}={}) {
  const selected = offer => codes?.size ? codes.has(offer) : !code || offer === code;
  const account = ozData?.accountId ?? ozData?.clientId;
  const metrics = account == null || String(account) === String(report.accountId) ? ozData?.dailyProducts : null;
  const missing = new Set(report.missingDays);
  for (const row of report.rows) if (row.unconfirmedTax) missing.add(row.day);
  const daily = new Map(), products = new Map();
  for (let t=Date.parse(report.from); t<=Date.parse(report.to); t+=86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    const lines = orderLines(snapshots?.[day],day,report.accountId);
    let orders = lines ? 0 : null;
    let ordersCents = orders;
    for (const [offer,item] of lines ?? []) {
      const {units} = item;
      if (!units || !selected(offer)) continue;
      orders += units;
      const cents = sellerAmount(item,metrics?.[day]?.[offer]);
      ordersCents = addAmount(ordersCents,cents);
      addOrderedProduct(products,offer,units,cents);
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
  return orderStats([...daily.values()],products);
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
  byAmount.unpriced = [...products.values()].filter(item=>item.cents==null).length;
  return {days,orders:totals(days,"orders"),sales:totals(days,"sales"),
    ...rankProducts(products,"units"),byAmount};
}
