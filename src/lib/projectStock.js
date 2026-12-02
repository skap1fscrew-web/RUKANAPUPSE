export const OWN_WAREHOUSES=Object.freeze({
  droprise:Object.freeze({id:'c77ced7f-5a34-11ed-0a80-09e60001cf68',name:'НАШ СКЛАД / Электроника'}),
  melori:Object.freeze({id:'bbe5af03-3f62-11ef-0a80-0c8d000a772e',name:'НАШ СКЛАД / Одежда'}),
});

export function scopedMsStock(data,project){
  const store=OWN_WAREHOUSES[project];
  return store&&data?.v===3&&data.project===project&&data.storeId===store.id&&Array.isArray(data.items)?data:null;
}

export function cardStockSources(product,msData,ozData,wbData,project,now=Date.now()){
  const pc=String(product.code||'').trim(),scoped=scopedMsStock(msData,project);
  const fresh=(data,age)=>{const t=Date.parse(data?.updatedAt);return Number.isFinite(t)&&now-t>=-60000&&now-t<=age;};
  const msRows=scoped&&fresh(scoped,3600000)&&pc?scoped.items.filter(x=>String(x.code||'').trim().split('_')[0]===pc):[];
  const hasMs=msRows.length>0,hasWb=!!wbData?.items&&wbData.v===2&&fresh(wbData,1800000);
  const hasOz=!!ozData?.stock?.codes&&fresh(ozData,1800000)&&!(ozData.errors||[]).some(e=>String(e).includes('/v2/analytics/stock_on_warehouses'));
  const wbRow=hasWb?(wbData.items[pc]||wbData.items[String(product.wb||'')]):null;
  const ms=msRows.reduce((n,x)=>n+Number(x.stock||0),0),wb=hasWb?Number(wbRow?.st||0):0,oz=hasOz?Number(ozData.stock.codes[pc]||0):0;
  return {pc,msRows,ms,wb,oz,hasMs,hasWb,hasOz,all:ms+wb+oz,complete:hasMs&&hasWb&&hasOz};
}
