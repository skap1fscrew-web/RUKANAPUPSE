export function stockHistoryView(snapshots,marketplace){
 const days={};
 for(const snapshot of snapshots){
  const items={};
  for(const row of snapshot.payload.rows||[]){
   const key=marketplace==='wb'?String(row.nmId??''):String(row.offer_id||'').split('_')[0];
   const quantity=marketplace==='wb'?row.quantity:row.available_stock_count;
   if(!key||quantity==null||!Number.isFinite(Number(quantity)))continue;
   items[key]=(items[key]||0)+Number(quantity);
  }
  const date=String(snapshot.snapshot_day).slice(0,10);
  days[date]={items,capturedAt:snapshot.captured_at};
 }
 return {days};
}
