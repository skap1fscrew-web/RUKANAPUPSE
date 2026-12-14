const valid = n => Number.isSafeInteger(n) && n >= 0;

function orderLines(snapshot,day,accountId) {
  // complete относится к цене покупателя. Для количества достаточно закрытого списка отправлений.
  if (!snapshot || snapshot.version !== 1 || snapshot.day !== day ||
      snapshot.accountId !== String(accountId) || !snapshot.items || typeof snapshot.items !== "object" ||
      Array.isArray(snapshot.items)) return null;
  const lines = Object.entries(snapshot.items);
  return lines.every(([code,item]) => code && valid(item?.units)) ? lines : null;
}

function totals(days,key) {
  const values = days.map(row => row[key]).filter(valid);
  return {count:values.length, units:values.length ? values.reduce((sum,n) => sum+n,0) : null};
}

export function ozonOrderStats(report,snapshots,{code="",itemsOnly=false}={}) {
  const missing = new Set(report.missingDays);
  for (const row of report.rows) if (row.unconfirmedTax) missing.add(row.day);
  const daily = new Map(), products = new Map();
  for (let t=Date.parse(report.from); t<=Date.parse(report.to); t+=86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    const lines = orderLines(snapshots?.[day],day,report.accountId);
    let orders = lines ? 0 : null;
    for (const [offer,{units}] of lines ?? []) {
      if (!units || (code && offer !== code)) continue;
      orders += units;
      products.set(offer,(products.get(offer) ?? 0)+units);
    }
    daily.set(day,{day,orders,sales:missing.has(day) ? null : 0});
  }
  // Журнал сохраняет все продажи, в том числе без известной себестоимости.
  for (const sale of report.costParts) {
    const row = daily.get(sale.day);
    if (row?.sales == null || (code && sale.code !== code) || (itemsOnly && !sale.code)) continue;
    if (sale.kind === "buyout" || sale.kind === "buyoutReturn") continue;
    if (!sale.archive && sale.cents <= 0) continue;
    const units = sale.archive ? sale.sold : sale.units;
    row.sales = valid(units) ? row.sales+units : null;
  }
  const days = [...daily.values()];
  const ranked = [...products].map(([code,units]) => ({code,units}))
    .sort((a,b) => b.units-a.units || a.code.localeCompare(b.code,"ru"));
  return {days,orders:totals(days,"orders"),sales:totals(days,"sales"),
    top:ranked.slice(0,7),other:ranked.slice(7).reduce((sum,item) => sum+item.units,0)};
}
