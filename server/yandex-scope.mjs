export const YM_CLIENT=330876903,YM_CAMPAIGNS=[149301840,149262353,149262707];
export function verifyYmCampaigns(data,cfg){
 const rows=data.campaigns;if(!Array.isArray(rows)||!cfg?.businessId)throw Error('YM_CAMPAIGNS');
 const selected=YM_CAMPAIGNS.map(id=>rows.find(c=>c.id===id));
 if(selected.some(c=>!c||c.clientId!==YM_CLIENT||c.business?.id!==Number(cfg.businessId)||c.apiAvailability!=='AVAILABLE'))throw Error('YM_OWNER_MISMATCH');
 return selected.map(c=>({id:c.id,name:c.domain,model:c.placementType,clientId:c.clientId}));
}
