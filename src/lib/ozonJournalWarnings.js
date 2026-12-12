// В старых отчётах подстановки отмечены только в расшифровке себестоимости.
function substitutions(report,metric,itemsOnly,code) {
  if(metric.substitutedCount!=null) {
    return {count:metric.substitutedCount,cents:metric.substitutedCents};
  }
  let count=0,cents=0;
  for(const row of report.costParts??[]) {
    if(!row.included||(!row.substituted&&row.costStatus!=="earlier-snapshot"))continue;
    if(code?row.code!==code:itemsOnly&&!row.code)continue;
    count++;
    cents+=row.costCents;
  }
  return {count,cents};
}

export function journalWarnings(report,metric,itemsOnly,code) {
  const {coverage={},missingDays=[]}=report;
  const buyouts=coverage.buyoutMissingDays??[];
  const monthly=coverage.monthlyBuyoutDays??[];
  const costs=substitutions(report,metric,itemsOnly,code);
  const incomplete=!!(metric.partial||metric.missingCost||metric.missingTax||metric.missingBeforeSpp||
    metric.excludedAccrualsCents||missingDays.length||buyouts.length||coverage.productsIncomplete||coverage.unallocated);
  if(!incomplete&&!metric.approximate&&!costs.count&&!monthly.length)return null;
  return {incomplete,missingDays,buyouts,monthly,costs,unallocated:coverage.productsIncomplete||coverage.unallocated};
}
