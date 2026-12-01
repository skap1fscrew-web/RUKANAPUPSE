const BASE='https://api.partner.market.yandex.ru';
const headers=token=>({'Api-Key':token,'Content-Type':'application/json'});
const request=async(url,token,body,fetcher=fetch)=>{
 const response=await fetcher(BASE+url,{method:'POST',headers:headers(token),body:JSON.stringify(body)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.status==='ERROR')throw new Error('YANDEX_TARIFF_API');
 return data;
};

export async function fetchYandexCommission(cfg,code,price,{fetcher=fetch}={}){
 if(!cfg?.apiKey||!cfg.businessId||!cfg.campaignId||!code||!(price>0))throw new Error('YANDEX_TARIFF_CONFIG');
 const mapped=await request(`/v2/businesses/${cfg.businessId}/offer-mappings`,cfg.apiKey,{offerIds:[String(code)],limit:10},fetcher);
 const rows=mapped.result?.offerMappings||[];
 const row=rows.find(x=>String(x.offer?.offerId||'').split('_')[0]===String(code))||rows[0];
 const dims=row?.offer?.weightDimensions,categoryId=row?.mapping?.marketCategoryId;
 if(!categoryId||![dims?.length,dims?.width,dims?.height,dims?.weight].every(x=>Number(x)>0))throw new Error('YANDEX_PRODUCT_PARAMETERS');
 const offer={categoryId:Number(categoryId),price:Number(price),length:Number(dims.length),width:Number(dims.width),height:Number(dims.height),weight:Number(dims.weight),quantity:1};
 const calculated=await request('/v2/tariffs/calculate',cfg.apiKey,{parameters:{campaignId:Number(cfg.campaignId)},offers:[offer]},fetcher);
 const tariffs=calculated.result?.offers?.[0]?.tariffs||[];
 const fee=tariffs.find(x=>x.type==='FEE');
 const parameter=fee?.parameters?.find(x=>x.name==='value'&&fee.parameters?.some(p=>p.name==='valueType'&&p.value==='relative'));
 const percent=Number(parameter?.value);
 if(!Number.isFinite(percent)||percent<0||percent>100)throw new Error('YANDEX_TARIFF_INVALID');
 return {percent,amount:Number(fee.amount),offerId:row.offer.offerId,categoryId:Number(categoryId),campaignId:Number(cfg.campaignId),updatedAt:new Date().toISOString()};
}
