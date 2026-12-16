function taxValues(metric, gap) {
  // В журнале в налог входят только группы с известными налогом и себестоимостью.
  const known=!gap && !metric?.missingTax && !metric?.missingCost && Number.isSafeInteger(metric?.taxCents);
  const cents=known ? (metric.taxCents===0 ? 0 : -metric.taxCents) : null;
  const base=!gap && Number.isSafeInteger(metric?.realizationBeforeSppCents) ? metric.realizationBeforeSppCents : null;
  const ratio=known && base>0 ? metric.taxCents/base*100 : null;
  return {cents,base,ratio};
}

export function ozonTaxTile(report) {
  const missing=new Set([...(report.missingDays??[]),...(report.coverage?.buyoutMissingDays??[])]);
  const daily=report.dailyMetrics??{};
  const days=[...new Set([...Object.keys(daily),...missing])].sort();
  const rows=days.map(day=>({day,...taxValues(daily[day],missing.has(day))}));
  return {...taxValues(report.metrics.all,missing.size>0),rows};
}
