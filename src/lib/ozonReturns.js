// В той же оценке, в которой возврат уменьшил реализацию. Суммы уже за все единицы.
export function ozonReturns(report) {
  const groups=new Map();
  const missing=!Array.isArray(report?.costParts)||report.missingDays?.length>0||
    report.coverage?.buyoutMissingDays?.length>0||report.rows?.some(row=>row.unconfirmedTax);
  for(const part of report?.costParts??[]){
    if(part.reversal || (part.archive ? !part.returned : !(part.cents<0)))continue;
    const units=part.archive?part.returned:part.units;
    const amount=part.kind==="buyoutReturn"?part.beforeSppCents:part.cents;
    const cents=part.archive?part.refundCents:Number.isSafeInteger(amount)?-amount:null;
    const code=part.code||(part.sku?"SKU "+part.sku:"Без артикула");
    const row=groups.get(code)??{code,cents:0,units:0};
    for(const [key,value] of [["cents",cents],["units",units]]){
      row[key]=row[key]!=null&&Number.isSafeInteger(value)&&value>0?row[key]+value:null;
    }
    groups.set(code,row);
  }
  const rows=[...groups.values()].sort((a,b)=>(b.cents??-1)-(a.cents??-1)||a.code.localeCompare(b.code,"ru"));
  const sum=key=>missing||rows.some(row=>row[key]==null)?null:rows.reduce((n,row)=>n+row[key],0);
  return {cents:sum("cents"),units:sum("units"),rows};
}
