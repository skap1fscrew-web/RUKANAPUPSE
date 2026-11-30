export async function fetchOzonCommission(cfg,offerIds,{fetcher=fetch}={}){
 const values=[];
 for(let i=0;i<offerIds.length;i+=1000){
  let cursor='';const seen=new Set();
  for(let page=0;page<100;page++){
   const response=await fetcher('https://api-seller.ozon.ru/v5/product/info/prices',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({filter:{visibility:'ALL',offer_id:offerIds.slice(i,i+1000)},limit:1000,cursor}),signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw new Error('OZON_TARIFF_HTTP_'+response.status);
   const data=await response.json();if(!Array.isArray(data.items))throw new Error('OZON_TARIFF_RESPONSE');
   for(const item of data.items){const n=item.commissions?.sales_percent_fbo;if(!offerIds.includes(item.offer_id)||n==null||!Number.isFinite(Number(n))||Number(n)<0||Number(n)>100)throw new Error('OZON_TARIFF_INVALID');values.push({offerId:item.offer_id,percent:Number(n)});}
   if(!data.items.length||!data.cursor)break;
   if(seen.has(data.cursor)||page===99)throw new Error('OZON_TARIFF_CURSOR');cursor=data.cursor;seen.add(cursor);
  }
 }
 if(new Set(values.map(x=>x.offerId)).size!==offerIds.length)throw new Error('OZON_TARIFF_INCOMPLETE');
 const rates=[...new Set(values.map(x=>x.percent))];
 return {scheme:'FBO',percent:rates.length===1?rates[0]:null,rates,updatedAt:new Date().toISOString()};
}
