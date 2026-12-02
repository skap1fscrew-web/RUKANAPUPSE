import {randomUUID} from 'node:crypto';
import {verifyYmCampaigns,YM_CAMPAIGNS,YM_CLIENT} from './yandex-rnp.mjs';

const codeOf=value=>String(value||'').trim().split('_')[0];
const imageUrl=value=>{try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}};

// Получаем полный ассортимент только магазинов Москвина, затем контент только их SKU.
// Общий businessId сам по себе не подтверждает принадлежность товара этому ИП.
export async function collectYandexProductDiscovery(cfg,{fetcher=fetch,pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 if(!cfg?.apiKey)throw Error('YM_MISSING_CREDENTIALS');
 const call=async(path,body)=>{const r=await fetcher('https://api.partner.market.yandex.ru'+path,{method:body?'POST':'GET',headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('YM_HTTP_'+r.status);const data=await r.json();if(data.status==='ERROR'||data.errors?.length)throw Error('YM_API_ERROR');return data;};
 verifyYmCampaigns(await call('/v2/campaigns'),cfg);
 const offers=[];
 for(const campaignId of YM_CAMPAIGNS){let cursor='';const seen=new Set(),skus=new Set();
  do{const data=await call(`/v2/campaigns/${campaignId}/offers?`+new URLSearchParams({limit:200,...(cursor?{pageToken:cursor}:{})}),{statuses:['PUBLISHED']});
   if(!Array.isArray(data.result?.offers))throw Error('YM_CATALOGUE');
   for(const offer of data.result.offers){if(!offer.offerId||offer.status!=='PUBLISHED'||skus.has(offer.offerId))throw Error('YM_CATALOGUE_SKU');skus.add(offer.offerId);offers.push({...offer,campaignId});}
   cursor=data.result.paging?.nextPageToken||'';if(cursor&&seen.has(cursor))throw Error('YM_CATALOGUE_CURSOR');seen.add(cursor);await pause(350);
  }while(cursor);
 }
 const ids=[...new Set(offers.map(o=>o.offerId))],content=new Map();
 for(let offset=0;offset<ids.length;offset+=100){const batch=ids.slice(offset,offset+100),data=await call(`/v2/businesses/${cfg.businessId}/offer-mappings`,{offerIds:batch});
  if(!Array.isArray(data.result?.offerMappings)||data.result.paging?.nextPageToken)throw Error('YM_CONTENT');
  for(const row of data.result.offerMappings){const o=row.offer;if(!o||!batch.includes(o.offerId)||content.has(o.offerId))throw Error('YM_CONTENT_SKU');content.set(o.offerId,o);}await pause(350);
 }
 const discovered=offers.map(o=>({market:'ym',code:codeOf(o.offerId),offerId:o.offerId,campaignId:o.campaignId,state:'sale',name:content.get(o.offerId)?.name,image:content.get(o.offerId)?.pictures?.[0]||content.get(o.offerId)?.mediaFiles?.pictures?.[0]?.url}));
 return {catalogueVersion:1,checkedAt:new Date().toISOString(),clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,discovered,items:Object.fromEntries(discovered.map(p=>[p.code,{state:'sale',reason:'Опубликован в магазине Москвина'}]))};
}

export function planMarketplaceProducts(existing,candidates,{status='',now=Date.now()}={}){
 const groups=new Map(),issues=[],products=[];
 for(const c of candidates){if(!['wb','ozon','ym'].includes(c.market))continue;const code=codeOf(c.code||c.offerId);if(!code||code.length>255||/[\x00-\x1f]/.test(code)){issues.push({code,reason:'Некорректный артикул'});continue;}(groups.get(code)||groups.set(code,[]).get(code)).push(c);}
 const knownCodes=new Set(existing.map(p=>codeOf(p.code))),knownWb=new Set(existing.map(p=>String(p.wb||'').trim()).filter(Boolean));
 for(const[code,variants]of groups){if(!variants.some(v=>v.state==='sale')||knownCodes.has(code))continue;
  if(variants.some(v=>v.wb&&knownWb.has(String(v.wb)))){issues.push({code,reason:'Артикул WB уже связан с другой карточкой сервиса'});continue;}
  const name=variants.map(v=>String(v.name||'').trim()).find(Boolean),image=variants.map(v=>imageUrl(v.image)).find(Boolean);
  if(!name||!image){issues.push({code,reason:'Нет подтверждённого названия или фото'});continue;}
  const wbIds=[...new Set(variants.map(v=>String(v.wb||'')).filter(Boolean))];
  if(wbIds.length>1){issues.push({code,reason:'Несколько карточек WB на один код; требуется сверка',wbIds});continue;}
  const id=randomUUID();products.push({id,code,name,image,wb:wbIds[0]||'',subject:'',status,cost:'',createdAt:now,marketplaceImport:{at:new Date(now).toISOString(),sources:variants.filter(v=>v.state==='sale').map(v=>({market:v.market,offerId:v.offerId,...(v.campaignId?{campaignId:v.campaignId}:{})}))}});
 }
 return {products,issues};
}

export async function importMarketplaceProducts(pool,project,candidates){
 if(!['melori','droprise'].includes(project))throw Error('PROJECT');
 const table=project==='melori'?'products':'droprise_products',settings=project==='melori'?'settings':'droprise_settings',client=await pool.connect();
 try{await client.query('BEGIN');await client.query("select set_config('app.actor',$1,true)",['market-product-import:'+project]);
  // Исключаем гонку с ручным созданием товара и вторым проходом импорта.
  await client.query(`lock table ${table} in share row exclusive mode`);
  const existing=(await client.query(`select data from ${table}`)).rows.map(x=>x.data),statuses=(await client.query(`select value from ${settings} where key='statuses'`)).rows[0]?.value||[];
  const plan=planMarketplaceProducts(existing,candidates,{status:statuses.some(s=>s.name==='В продаже')?'В продаже':''});
  for(const p of plan.products)await client.query(`insert into ${table}(id,data) values($1,$2::jsonb)`,[p.id,JSON.stringify(p)]);
  await client.query('COMMIT');return {added:plan.products.map(p=>({id:p.id,code:p.code,name:p.name,sources:p.marketplaceImport.sources})),issues:plan.issues};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
