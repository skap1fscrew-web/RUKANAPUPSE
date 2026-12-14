const categoryByKind = {
  sale:"sales",refund:"sales",realization:"sales",buyout:"buyouts",buyoutReturn:"buyouts",commission:"fees",
  acquiring:"fees",logistics:"logistics",advertising:"ads",account:"services",
};
export const categoryOf = row => row.category??categoryByKind[row.kind]??"other";

// Как и реализация, обе плитки относятся к выбранному периоду и товару.
// Фильтр статей сужает только детализацию журнала.
export function advertisingMetrics(report,realizationCents,itemsOnly=false,code="") {
  const unknown={expenseCents:null,ratio:null};
  if(!report)return unknown;
  const days=(Date.parse(report.to)-Date.parse(report.from))/86400000+1;
  if(report.missingDays?.length>=days)return unknown;
  let expenseCents=0;
  for(const row of report.rows) {
    if((itemsOnly&&row.scope!=="item")||(code&&row.code!==code)||categoryOf(row)!=="ads")continue;
    if(!Number.isSafeInteger(row.cents))return unknown;
    // Расход в журнале отрицательный. Возмещения уменьшают расход.
    expenseCents-=row.cents;
  }
  return {expenseCents,ratio:realizationCents>0 ? expenseCents/realizationCents*100 : null};
}
