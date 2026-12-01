import {moscowDay} from './stock-history.mjs';
export function parseWbRatings(data){
 const items={};for(const p of data?.data?.products||data?.products||[]){
  const rating=p.reviewRating??p.nmReviewRating, count=p.feedbacks??p.nmFeedbacks;
  if(p.id&&rating!=null&&count!=null&&Number.isFinite(Number(rating))&&Number(rating)>=0&&Number(rating)<=5&&Number.isInteger(Number(count))&&Number(count)>=0)items[String(p.id)]={rating:Number(rating),count:Number(count)};
 }return items;
}
export async function collectRatingDay(pool,project,{fetcher=fetch}={}){
 const table=project==='melori'?'settings':'droprise_settings',productTable=project==='melori'?'products':'droprise_products',day=moscowDay();
 const products=(await pool.query(`select data from ${productTable}`)).rows.map(x=>x.data).filter(x=>!x.deletedAt&&x.code);
 const wbIds=[...new Set(products.map(x=>String(x.wb||'').trim()).filter(x=>/^\d+$/.test(x)))];const wb={items:{},error:null};
 const wbLinks=Object.fromEntries(products.filter(p=>/^\d+$/.test(String(p.wb||''))).map(p=>[String(p.code),String(p.wb)]));const vendorMatches={};
 const keys=(await pool.query(`select key,value from ${table} where key in ('wbAdKey','wbApiKey')`)).rows;
 const tokens=[keys.find(x=>x.key==='wbAdKey')?.value,keys.find(x=>x.key==='wbApiKey')?.value].filter(x=>typeof x==='string'&&x);
 const ratings={};let token;
 for(const candidate of tokens){try{
  for(let offset=0;;offset+=1000){
   const response=await fetcher('https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products',{method:'POST',headers:{Authorization:candidate,'Content-Type':'application/json'},body:JSON.stringify({selectedPeriod:{start:day,end:day},nmIds:[],skipDeletedNm:false,orderBy:{field:'openCard',mode:'desc'},limit:1000,offset}),signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error('WB_HTTP_'+response.status);const data=await response.json();if(!Array.isArray(data.data?.products))throw Error('WB_RESPONSE');
   for(const row of data.data.products){const p=row.product;if(p?.nmId&&p.feedbackRating!=null&&Number.isFinite(Number(p.feedbackRating))&&p.feedbackRating>=0&&p.feedbackRating<=5){ratings[String(p.nmId)]=Number(p.feedbackRating);const code=String(p.vendorCode||'').trim().split('_')[0];(vendorMatches[code]||=new Set()).add(String(p.nmId));}}
   token=candidate;if(data.data.products.length<1000)break;await new Promise(r=>setTimeout(r,21000));
  }break;
 }catch{}}
 for(const p of products){const code=String(p.code);if(!wbLinks[code]&&vendorMatches[code]?.size===1)wbLinks[code]=[...vendorMatches[code]][0];}
 const linkedIds=[...new Set(Object.values(wbLinks))];
 if(token)for(const nm of linkedIds){if(ratings[nm]==null)continue;try{
  const response=await fetcher('https://feedbacks-api.wildberries.ru/api/v1/feedbacks?'+new URLSearchParams({nmId:nm,isAnswered:'false',take:'1',skip:'0'}),{headers:{Authorization:token},signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('WB_FEEDBACKS_HTTP');const data=await response.json();const archive=data.data?.countArchive,unanswered=data.data?.countUnanswered;
  if(data.error||!Number.isInteger(archive)||!Number.isInteger(unanswered)||archive<0||unanswered<0)throw Error('WB_COUNT');
  for(const p of products)if(wbLinks[String(p.code)]===nm)wb.items[p.code]={rating:ratings[nm],count:archive+unanswered,nmId:nm,capturedAt:new Date().toISOString(),source:'WB Seller API: feedbackRating воронки, countArchive + countUnanswered по nmId; аналитика обновляется раз в 2 часа'};
 }catch{}await new Promise(r=>setTimeout(r,400));}
 if(!Object.keys(wb.items).length)wb.error='WB не вернул оценку и число отзывов';
 const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;const ozon={items:{},error:'Источник рейтинга Ozon пока недоступен'};
 if(cfg?.clientId&&cfg?.apiKey){try{const r=await fetcher('https://api-seller.ozon.ru/v2/review/list',{method:'POST',headers:{'Client-Id':String(cfg.clientId),'Api-Key':cfg.apiKey,'Content-Type':'application/json'},body:JSON.stringify({limit:20,status:'ALL',sort_dir:'DESC'}),signal:AbortSignal.timeout(15000)});ozon.error=r.status===403?'API отзывов Ozon недоступен на текущей подписке':r.ok?'Доступ к отзывам есть; источник итогового рейтинга карточки требует подключения':'Ошибка API отзывов Ozon: HTTP '+r.status;}catch{ozon.error='API отзывов Ozon временно недоступен';}}
 if(moscowDay()!==day)throw Error('RATING_DAY_ENDED');
 const payload={collectorVersion:2,day,checkedAt:new Date().toISOString(),wb,ozon};
 await pool.query(`insert into ${table}(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,['ratingHistory:'+day,JSON.stringify(payload)]);
 return {project,day,wbItems:Object.keys(wb.items).length,wbError:wb.error,ozonError:ozon.error};
}
export function startRatingHistory(pool){
 let running=false;const tick=async()=>{if(running)return;running=true;try{for(const project of ['melori','droprise']){const table=project==='melori'?'settings':'droprise_settings',day=moscowDay();const stored=(await pool.query(`select value from ${table} where key=$1`,['ratingHistory:'+day])).rows[0]?.value;const closing=new Date().getUTCHours()===20&&new Date().getUTCMinutes()===50;if(!stored||stored.collectorVersion!==2||(closing&&Date.parse(stored.checkedAt)<Date.parse(day+'T20:50:00Z')))console.log('rating_history',JSON.stringify(await collectRatingDay(pool,project)));}}catch{console.error('rating_history_failed');}finally{running=false;}};
 void tick();const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);
}
