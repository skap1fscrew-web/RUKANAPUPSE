// У разных товаров разные знаменатели. Считаем доли и среднюю по исходным суммам.
function combinedMetrics(products,day) {
  const values=products.map(row=>day?row.dailyMetrics?.[day]:row.metrics).filter(Boolean);
  if(day&&products.length&&!values.length)return {
    profitCents:0,realizationCents:0,penaltyCents:0,taxCents:0,realizationBeforeSppCents:0,
  };
  if(!values.length)return {profitCents:null,costCents:null,roi:null,margin:null};
  if(values.length===1)return values[0];
  const sum=field=>values.every(m=>Number.isSafeInteger(m[field]))
    ?values.reduce((total,m)=>total+m[field],0):null;
  const partial=values.some(m=>m.partial);
  const profitCents=partial?null:sum("profitCents");
  const costCents=sum("costCents");
  const missingBeforeSpp=values.some(m=>m.missingBeforeSpp);
  const beforeSppCents=missingBeforeSpp?null:sum("beforeSppCents");
  const expense=sum("logisticsExpenseCents"),units=sum("logisticsNetUnits");
  return {
    profitCents,costCents,beforeSppCents,missingBeforeSpp,
    taxCents:sum("taxCents"),accrualsCents:sum("accrualsCents"),
    excludedAccrualsCents:sum("excludedAccrualsCents"),
    missingCost:sum("missingCost"),missingTax:sum("missingTax"),
    substitutedCount:sum("substitutedCount"),substitutedCents:sum("substitutedCents"),
    partial,approximate:values.some(m=>m.approximate),
    marketplaceBuyoutCents:sum("marketplaceBuyoutCents"),marketplaceBuyoutUnits:sum("marketplaceBuyoutUnits"),
    realizationCents:sum("realizationCents"),realizationUnits:sum("realizationUnits"),
    realizationBeforeSppCents:sum("realizationBeforeSppCents"),
    penaltyCents:sum("penaltyCents"),
    averageLogisticsCents:units>0&&expense!=null?Math.round(expense/units):null,
    roi:profitCents!=null&&costCents>0?profitCents/costCents*100:null,
    margin:profitCents!=null&&beforeSppCents>0?profitCents/beforeSppCents*100:null,
  };
}

export function filterOzonJournal(report,codes) {
  if(!report||!codes.size)return report;
  const matches=row=>codes.has(row.code);
  const products=report.products.filter(matches);
  const missingBuyouts=new Set(report.coverage?.buyoutMissingDays);
  const dailyMetrics=Object.fromEntries(Object.keys(report.dailyMetrics??{}).map(day=>{
    const metric=combinedMetrics(products,day);
    if(!missingBuyouts.has(day))return [day,metric];
    return [day,{...metric,partial:true,profitCents:null,roi:null,margin:null,
      marketplaceBuyoutCents:null,marketplaceBuyoutUnits:null,realizationBeforeSppCents:null}];
  }));
  return {...report,products,dailyMetrics,
    rows:report.rows.filter(row=>row.scope==="item"&&matches(row)),
    costParts:report.costParts.filter(matches),
    taxParts:(report.taxParts??[]).filter(matches),
    metrics:{...report.metrics,all:combinedMetrics(products)},
  };
}
