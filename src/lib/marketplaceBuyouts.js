// Цена продавца уже содержит знак возврата. Суммы начислений и себестоимость здесь не участвуют.
export function marketplaceBuyouts(parts) {
  const groups=new Map();
  for(const part of parts??[]){
    if(part.kind!=="buyout"&&part.kind!=="buyoutReturn")continue;
    const code=part.code||`SKU ${part.sku}`;
    const row=groups.get(code)??{code,units:0,cents:0};
    row.units=row.units!=null&&Number.isSafeInteger(part.units)&&part.units>0
      ?row.units+(part.kind==="buyout"?part.units:-part.units):null;
    row.cents=row.cents!=null&&Number.isSafeInteger(part.beforeSppCents)
      ?row.cents+part.beforeSppCents:null;
    groups.set(code,row);
  }
  return [...groups.values()].sort((a,b)=>Number(a.cents==null)-Number(b.cents==null)||
    b.cents-a.cents||a.code.localeCompare(b.code,"ru"));
}
