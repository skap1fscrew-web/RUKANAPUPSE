import {loadActualRedemption} from './actual-redemption.mjs';
import {loadYmAccruals} from './yandex-accruals.mjs';
import {loadMarketSummary} from './market-summary.mjs';
import {createAnalyticsApi} from './ai-api.mjs';
import {createMcpHttp,isMcpPath} from './ai-mcp-http.mjs';
import {logisticsPerSale} from './logistics-history.mjs';
import {loadYandexRnp,loadYandexCalculatorContext} from './yandex-rnp.mjs';
import {loadWbRnp,loadWbRnpAccruals} from './wb-rnp.mjs';
import {loadWbCalculatorContext} from './wb-economics-history.mjs';
import {productLinks} from './product-links.mjs';
import {fetchOzonCommission} from './ozon-tariff.mjs';
import {fetchYandexCommission} from './yandex-tariff.mjs';
import {createYandexCardStockLoader} from './yandex-card-stock.mjs';
import {YM_CLIENT} from './yandex-scope.mjs';
import {redemptionForecast,shiftDay} from './redemption-history.mjs';
import {priceHistoryView} from './price-history.mjs';
import {transitHistory} from './wb-transit.mjs';
import {ozonTransit} from './rnp-transit.mjs';
import {stockHistoryView} from './stock-history-view.mjs';
import {loadInventoryCostHistory} from './inventory-cost.mjs';
import {loadCalculatorContext} from './ozon-calculator-context.mjs';
import {loadOzonFinanceSummary,validOzonFinanceRange} from './ozon-finance-summary.mjs';
import {loadOzonFinanceJournal} from './ozon-finance-journal.mjs';
import {loadOzonRnpAccruals,validOzonRnpAccrualRange} from './ozon-rnp-accruals.mjs';
import {addOzonRnpProfit} from './ozon-rnp-profit.mjs';
import {loadProductSalesHistory} from './product-sales-history.mjs';
import {decideProductAbcReview, readProductAbcReview, saveManualProductAbc} from './product-abc-review.mjs';
import {loadTaxSettings,saveTaxSettings} from './tax-settings.mjs';
import {historyDay} from './history-policy.mjs';
import {ApiError,runQuery,changes} from './data.mjs';
import {login,session,logout,sessionCookie,requireCsrf,requestReset,resetPassword,sameSecret,rateLimit,sha} from './auth.mjs';
import {legacyRest} from './legacy-rest.mjs';
import {telegramBloggerDelivery} from './telegram-blogger-delivery.mjs';
const integrations=new Set(['wb-stocks','wb-adv','wb-funnel','wb-orders','wb-sales','wb-orders-sum','wb-rating','oz-sum','oz-adv','ms-stock']);
const telegram=new Set(['tg-blogger','tg-blogger-webhook','tg-webhook','tg-tick']);
export function createApp({pool,origin,secure=true,serviceKey,readOnly=false,aiEnabled=false,mcpGrantId,telegramEnabled=false,sendMail,loadFunction,logger=console}) {
 if(!origin||!serviceKey||serviceKey.length<32)throw new Error('Нужны APP_ORIGIN и INTERNAL_SERVICE_KEY (от 32 символов)');
 const tariffCache=new Map();
 const loadYandexCardStock=createYandexCardStockLoader();
 const json=(value,status=200,headers={})=>Response.json(value,{status,headers:{'Cache-Control':'no-store',...headers}});
 const analytics=aiEnabled ? createAnalyticsApi(pool,logger) : null;
 const mcp=analytics && !readOnly && mcpGrantId && createMcpHttp({pool,origin,analytics,json,grantId:mcpGrantId});
 return async(request,{ip='unknown'}={})=>{
  try {
   const url=new URL(request.url),path=url.pathname;
   if(path==='/healthz') {await pool.query('select 1');return json({ok:true});}
   const source=request.headers.get('origin');
   if(isMcpPath(path)) {
    if(!mcp)throw new ApiError(404,'Не найдено');
    return await mcp(request,url,source);
   }
   if(source&&source!==origin)throw new ApiError(403,'Недопустимый источник запроса');
   if(path.startsWith('/api/ai/')) {
    if(!analytics)throw new ApiError(404,'Не найдено');
    return await analytics(request,url,json);
   }
   if(path==='/api/app-config'&&request.method==='GET')return json({readOnly});
   if(path==='/api/telegram-blogger-delivery') {
    if(!telegramEnabled||readOnly)throw new ApiError(503,'Telegram в этом окружении отключён');
    return json(await telegramBloggerDelivery(pool,request,process.env.TG_BLOGGER_WEBHOOK_SECRET));
   }
   if(path.startsWith('/rest/v1/')) {
    if(!sameSecret(request.headers.get('authorization'),'Bearer '+serviceKey))throw new ApiError(401,'Нет доступа');
    if(readOnly&&request.method!=='GET')throw new ApiError(503,'Сервис временно доступен только для чтения');
    return await legacyRest(pool,request);
   }
   if(path.startsWith('/functions/v1/')) {
    const name=path.slice('/functions/v1/'.length);
    if(!integrations.has(name)&&!telegram.has(name))throw new ApiError(404,'Обработчик не найден');
    if(telegram.has(name)) {
     if(!telegramEnabled||readOnly)throw new ApiError(503,'Telegram в этом окружении отключён');
    }else{
     const user=await session(pool,request);if(!user)throw new ApiError(401,'Войдите в сервис');
     if(request.method!=='POST')throw new ApiError(405,'Метод недоступен');
     requireCsrf(request,user);await rateLimit(pool,'integration:'+sha(user.id),60,1);
    }
    if(name==='oz-adv'){
     const body=await request.json();
     for(const table of ['settings','droprise_settings']){
      const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;
      if(!cfg?.perfId||String(cfg.perfId)!==String(body.clientId))continue;
      const value=(await pool.query(`select value from ${table} where key='ozAd'`)).rows[0]?.value||{ad:{},dailyProducts:{},bySku:{},partial:true,errors:['Реклама загружается в фоне']};
      const state=(await pool.query(`select value from ${table} where key='ozAdSync'`)).rows[0]?.value;
      return json({...value,sync:{phase:state?.phase||'queued',error:state?.error||null,nextAt:state?.nextAt||null}});
     }
     throw new ApiError(400,'Не найдены настройки рекламы проекта');
    }
    return await (await loadFunction(name))(request);
   }
   if(!path.startsWith('/api/'))throw new ApiError(404,'Не найдено');
   if(request.method!=='GET'&&!request.headers.get('content-type')?.startsWith('application/json'))throw new ApiError(415,'Нужен JSON');
   if(path==='/api/auth/login'&&request.method==='POST') {
    const signed=await login(pool,await request.json(),ip);return json({user:signed.user,csrf:signed.csrf},200,{'Set-Cookie':sessionCookie(signed.token,secure)});
   }
   if(path==='/api/auth/reset'&&request.method==='POST') {
    if(!sendMail)throw new ApiError(503,'Отправка писем пока не настроена');
    await requestReset(pool,await request.json(),ip,sendMail,origin);return json({ok:true});
   }
   if(path==='/api/auth/reset/confirm'&&request.method==='POST') {await resetPassword(pool,await request.json(),ip);return json({ok:true});}
   const user=await session(pool,request);
   if(path==='/api/auth/session'&&request.method==='GET')return json(user?{user:{id:user.id,email:user.email},csrf:user.csrf}:{user:null});
   if(!user)throw new ApiError(401,'Войдите в сервис');
   if(path==='/api/product-abc'&&request.method==='GET'){
    const project=url.searchParams.get('project');
    if(!['droprise','melori'].includes(project))throw new ApiError(400,'Некорректный проект');
    return json(await readProductAbcReview(pool,project));
   }
   if(path==='/api/market-summary'&&request.method==='GET'){
    const {project,market,from,to}=Object.fromEntries(url.searchParams);
    if(!['droprise','melori'].includes(project)||!(market==='wb'||(project==='droprise'&&market==='ym'))||
       !validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Недоступная площадка, проект или период');
    return json({report:await loadMarketSummary(pool,project,market,from,to)});
   }
   if(path==='/api/ozon-actual-redemption'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['droprise','melori'].includes(project)||!validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Некорректный проект или период');
    return json({report:await loadActualRedemption(pool,project,from,to)});
   }
   if(path==='/api/ozon-finance-journal'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['droprise','melori'].includes(project)||!validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Некорректный проект или период');
    return json({report:await loadOzonFinanceJournal(pool,project,from,to,{readOnly})});
   }
   if(path==='/api/ozon-finance-summary'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(project!=='droprise'||!validOzonFinanceRange(from,to))throw new ApiError(400,'Доступен октябрь 2026 года по Ozon ИП Москвин');
    return json({report:await loadOzonFinanceSummary(pool,from,to)});
   }
   if(path==='/api/ozon-rnp-accruals'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['droprise','melori'].includes(project)||!validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Некорректный проект или период начислений');
    const result=await loadOzonRnpAccruals(pool,project,from,to);
    return json(url.searchParams.get('profit')==='1' ? await addOzonRnpProfit(pool,project,from,to,result) : result);
   }
   if(path==='/api/ym-rnp-accruals'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(project!=='droprise'||!validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Некорректный проект или период ЯМ');
    return json(await loadYmAccruals(pool,from,to));
   }
   if(path==='/api/wb-rnp-accruals'&&request.method==='GET'){
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['droprise','melori'].includes(project)||!validOzonRnpAccrualRange(from,to))throw new ApiError(400,'Некорректный проект или период начислений');
    return json(await loadWbRnpAccruals(pool,project,from,to,url.searchParams.get('profit')==='1'));
   }
   if(path==='/api/product-sales-history'&&request.method==='GET'){
    const code=url.searchParams.get('code')?.trim();
    if(url.searchParams.get('project')!=='droprise'||!code?.split('_')[0]||code.length>100)throw new ApiError(400,'Некорректный проект или товар');
    return json(await loadProductSalesHistory(pool,code));
   }
   if(request.method!=='GET')requireCsrf(request,user);
   if(path==='/api/product-abc/decision'&&request.method==='POST'){
    if(readOnly)throw new ApiError(503,'Сервис временно доступен только для чтения');
    const body=await request.json();
    const {project,id,action}=body||{};
    if(!['droprise','melori'].includes(project)||typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||!['accept','keep'].includes(action)){
     throw new ApiError(400,'Некорректное решение ABC');
    }
    return json(await decideProductAbcReview(pool,project,{id,action,actor:user.id}));
   }
   if(path==='/api/product-abc/manual'&&request.method==='POST'){
    if(readOnly)throw new ApiError(503,'Сервис временно доступен только для чтения');
    const {project,productId,market,category}=(await request.json())||{};
    if(!['droprise','melori'].includes(project)||!['ozon','wb','ym'].includes(market)||!['A','B','C',null].includes(category)||
      typeof productId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(productId)){
     throw new ApiError(400,'Некорректная категория ABC');
    }
    return json(await saveManualProductAbc(pool,project,{productId:productId.toLowerCase(),market,category,actor:user.id}));
   }
   if(path==='/api/tax-settings'&&request.method==='GET'){
    return json(await loadTaxSettings(pool,url.searchParams.get('month')));
   }
   if(path==='/api/tax-settings'&&request.method==='POST'){
    if(readOnly)throw new ApiError(503,'Сервис временно доступен только для чтения');
    return json(await saveTaxSettings(pool,await request.json()));
   }
   if(path==='/api/auth/logout'&&request.method==='POST') {await logout(pool,request);return json({ok:true},200,{'Set-Cookie':sessionCookie('',secure,0)});}
   if(['/api/yandex-rnp','/api/yandex-calculator-context'].includes(path)&&request.method==='GET') {
    if(url.searchParams.get('project')!=='droprise')throw new ApiError(400,'РНП Яндекс Маркета подключён только для ИП Москвина');
    if(path==='/api/yandex-calculator-context'){const code=url.searchParams.get('code');if(!code||code.length>100)throw new ApiError(400,'Некорректный товар');return json(await loadYandexCalculatorContext(pool,code));}
    const from=url.searchParams.get('from'),to=url.searchParams.get('to'),window=Number(url.searchParams.get('window')||7),valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>62*86400000||![7,28].includes(window))throw new ApiError(400,'Некорректный период ЯМ');return json(await loadYandexRnp(pool,from,to,window));
   }
   if(path==='/api/product-links'&&request.method==='GET'){
    const project=url.searchParams.get('project'),code=url.searchParams.get('code')?.trim();
    if(!['melori','droprise'].includes(project)||!code||code.length>100)throw new ApiError(400,'Некорректный проект или товар');
    return json(await productLinks(pool,project,code));
   }
   if(path==='/api/yandex-card-stock'&&request.method==='GET') {
    const project=url.searchParams.get('project'),code=url.searchParams.get('code')?.trim();
    const base=code?.split('_')[0];
    if(project!=='droprise'||!base||code.length>100)throw new ApiError(400,'Некорректный проект или товар');
    const [settings, snapshot]=await Promise.all([
     pool.query("select key,value from droprise_settings where key in ('ymCfg','ymCatalogue','marketAvailability')"),
     pool.query(`select distinct offer->>'offerId' as sku from (
      select value->'rows' as rows from droprise_settings where key like 'directYmStock:%' order by key desc limit 1
     ) latest cross join lateral jsonb_array_elements(case when jsonb_typeof(latest.rows)='array' then latest.rows else '[]'::jsonb end) as offer
     where split_part(offer->>'offerId','_',1)=$1`,[base]),
    ]);
    const {ymCfg,ymCatalogue,marketAvailability}=Object.fromEntries(settings.rows.map(row=>[row.key,row.value]));
    const discovered=marketAvailability?.ym;
    const aliases=[
     ...(ymCatalogue?.clientId===YM_CLIENT ? (Object.hasOwn(ymCatalogue.items||{},base)?ymCatalogue.items[base]:[]) : []).map(row=>row.offerId),
     ...(discovered?.clientId===YM_CLIENT ? (discovered.discovered||[]).filter(row=>row.code===base) : []).map(row=>row.offerId),
     ...snapshot.rows.map(row=>row.sku),
    ];
    return json(await loadYandexCardStock(ymCfg,code,aliases));
   }
   if(path==='/api/wb-rnp'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to'),window=Number(url.searchParams.get('window')||7);
    const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!['melori','droprise'].includes(project)||!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>62*86400000||![7,28].includes(window))throw new ApiError(400,'Некорректный период WB');
    return json(await loadWbRnp(pool,project,from,to,window));
   }
   if(path==='/api/wb-calculator-context'&&request.method==='GET') {
    const project=url.searchParams.get('project'),code=url.searchParams.get('code');if(!['melori','droprise'].includes(project)||!code||code.length>100)throw new ApiError(400,'Некорректный товар');
    const commissionOnly=project==='droprise'&&url.searchParams.get('only')==='commission';
    return json(await loadWbCalculatorContext(pool,project,code,{commissionOnly}));
   }
   if(path==='/api/ozon-calculator-context'&&request.method==='GET') {
    const project=url.searchParams.get('project'),code=url.searchParams.get('code');
    if(!['melori','droprise'].includes(project)||!code||code.length>100)throw new ApiError(400,'Некорректный товар');
    return json(await loadCalculatorContext(pool,project,code));
   }
   if(path==='/api/ozon-fbo-commission'&&request.method==='GET') {
    const project=url.searchParams.get('project'),code=url.searchParams.get('code');
    if(!['melori','droprise'].includes(project)||!code||code.length>100)throw new ApiError(400,'Некорректный товар');
    const cacheKey=project+':'+code,cached=tariffCache.get(cacheKey);
    if(cached&&Date.now()-cached.time<300000&&url.searchParams.get('refresh')!=='1')return json(cached.value);
    const table=project==='melori'?'settings':'droprise_settings';
    const cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;
    if(!cfg?.clientId||!cfg.apiKey)throw new ApiError(400,'Подключите Ozon в настройках проекта');
    const products=(await pool.query("select payload->'products' as products from app_private.stock_snapshots where project=$1 and marketplace='ozon' order by snapshot_day desc limit 1",[project])).rows[0]?.products||[];
    const offers=[...new Set(products.filter(p=>String(p.offer_id).split('_')[0]===code).map(p=>p.offer_id))];
    if(!offers.length)offers.push(code);
    let value;try{value=await fetchOzonCommission(cfg,offers);}catch{throw new ApiError(502,'Не удалось получить комиссию FBO Ozon');}
    tariffCache.set(cacheKey,{time:Date.now(),value});return json(value);
   }
   if(path==='/api/rating-history'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['melori','droprise'].includes(project)||!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||'')||from>to)throw new ApiError(400,'Некорректный период');
    const table=project==='melori'?'settings':'droprise_settings';
    const rows=(await pool.query(`select value from ${table} where key >= $1 and key <= $2`,['ratingHistory:'+from,'ratingHistory:'+to])).rows;
    return json({days:Object.fromEntries(rows.map(x=>[x.value.day,x.value]))});
   }
   if(path==='/api/inventory-cost-history'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!['melori','droprise'].includes(project)||!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||'')||from>to)throw new ApiError(400,'Некорректный период');
    return json(await loadInventoryCostHistory(pool,project,from,to));
   }
   if(path==='/api/roi-forecast'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!['melori','droprise'].includes(project)||!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>62*86400000)throw new ApiError(400,'Некорректный период');
    const table=project==='melori'?'settings':'droprise_settings',today=historyDay();
    const rows=(await pool.query(`select value from ${table} where key between $1 and $2`,['ozRoiDay:'+from,'ozRoiDay:'+to])).rows;
    return json({start:'2026-12-01',days:Object.fromEntries(rows.filter(x=>x.value.day>='2026-12-01'&&x.value.day<=today&&x.value.version===1).map(x=>[x.value.day,x.value]))});
   }
   if(path==='/api/yandex-connection'&&request.method==='GET') {
    const project=url.searchParams.get('project');
    if(!['melori','droprise'].includes(project))throw new ApiError(400,'Некорректный проект');
    const table=project==='melori'?'settings':'droprise_settings';
    const cfg=(await pool.query(`select value from ${table} where key='ymCfg'`)).rows[0]?.value;
    if(!cfg?.apiKey)return json({connected:false,campaigns:[]});
    const ids=project==='droprise'?[149301840,149262353,149262707]:[];
    const response=await fetch('https://api.partner.market.yandex.ru/v2/campaigns',{headers:{'Api-Key':cfg.apiKey},signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new ApiError(502,'Не удалось проверить доступ к Яндекс Маркету');
    const data=await response.json();
    const campaigns=(data.campaigns||[]).filter(c=>ids.includes(c.id)&&c.clientId===330876903).map(c=>({id:c.id,name:c.domain,model:c.placementType}));
    return json({connected:campaigns.length===ids.length&&ids.length>0,hasKey:true,businessId:cfg.businessId,campaigns,checkedAt:new Date().toISOString()});
   }
   if(path==='/api/yandex-commission'&&request.method==='GET') {
    const project=url.searchParams.get('project'),code=url.searchParams.get('code'),price=Number(url.searchParams.get('price'));
    if(!['melori','droprise'].includes(project)||!code||code.length>100||!(price>0))throw new ApiError(400,'Некорректный товар или цена');
    const cacheKey=`ym:${project}:${code}:${price}`,cached=tariffCache.get(cacheKey);
    if(cached&&Date.now()-cached.time<300000&&url.searchParams.get('refresh')!=='1')return json(cached.value);
    const table=project==='melori'?'settings':'droprise_settings';
    const cfg=(await pool.query(`select value from ${table} where key='ymCfg'`)).rows[0]?.value;
    if(!cfg?.apiKey||!cfg.businessId||!cfg.campaignId)throw new ApiError(400,'Подключите Яндекс Маркет в настройках проекта');
    let value;try{value=await fetchYandexCommission(cfg,code,price);}catch(error){
     if(error.message==='YANDEX_PRODUCT_PARAMETERS')throw new ApiError(400,'У товара на Яндекс Маркете не заполнены категория или габариты');
     throw new ApiError(502,'Не удалось получить комиссию Яндекс Маркета');
    }
    tariffCache.set(cacheKey,{time:Date.now(),value});return json(value);
   }
   if(path==='/api/redemption-forecast'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to'),window=Number(url.searchParams.get('window')||7);
    const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!['melori','droprise'].includes(project)||!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>62*86400000||![7,28].includes(window))throw new ApiError(400,'Некорректный период');
    if(from>historyDay())return json({days:{},window});
    const table=project==='melori'?'settings':'droprise_settings';
    const finance=(await pool.query(`select h.accrual_day::text,h.payload from app_private.ozon_logistics_days h
      join ${table} cfg on cfg.key='ozCfg' and cfg.value->>'clientId'=h.payload->>'accountId'
      where h.project=$1 and h.accrual_day between $2 and $3
        and h.payload->>'source'='/v1/finance/accrual/by-day' and jsonb_typeof(h.payload->'accruals')='array'`,
      [project,shiftDay(from,-window),shiftDay(to,-1)])).rows;
    const returns=(await pool.query(`select payload from app_private.ozon_returns_history where project=$1
      and payload->>'accountId'=(select value->>'clientId' from ${table} where key='ozCfg')`,[project])).rows[0]?.payload||{};
    const products=(await pool.query(`select payload->'products' as products from app_private.stock_snapshots
      where project=$1 and marketplace='ozon' and account_id=(select value->>'clientId' from ${table} where key='ozCfg')
      order by snapshot_day desc limit 1`,[project])).rows[0]?.products||[];
    const skuMap={};for(const p of products)for(const sku of [p.sku,...(p.sources||[]).map(x=>x.sku)])if(sku)skuMap[String(sku)]=String(p.offer_id).split('_')[0];
    const days=redemptionForecast(finance,returns,skuMap,from,to,window);
    return json({days,window});
   }
   if(path==='/api/buyer-price-history'&&request.method==='GET') {
    const project=url.searchParams.get('project'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!['melori','droprise'].includes(project)||!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>62*86400000)throw new ApiError(400,'Некорректный период');
    const table=project==='melori'?'settings':'droprise_settings',cfg=(await pool.query(`select value from ${table} where key='ozCfg'`)).rows[0]?.value;
    const rows=(await pool.query('select key,payload as value from app_private.ozon_buyer_price_cache where project=$1 and key >= $2 and key <= $3',[project,'ozBuyerDay:'+from,'ozBuyerDay:'+to])).rows;
    const state=(await pool.query("select payload as value from app_private.ozon_buyer_price_cache where project=$1 and key='ozBuyerSync'",[project])).rows[0]?.value;
    return json({days:Object.fromEntries(rows.filter(r=>r.key.slice(11)<=historyDay()&&r.value.accountId===String(cfg?.clientId)).map(r=>[r.key.slice(11),r.value])),sync:{phase:state?.phase||'queued',day:state?.day,error:!!state?.error}});
   }
   if(path==='/api/market-availability'&&request.method==='GET') {
    const project=url.searchParams.get('project');if(!['melori','droprise'].includes(project))throw new ApiError(400,'Некорректный проект');
    const table=project==='melori'?'settings':'droprise_settings';
    return json((await pool.query(`select value from ${table} where key='marketAvailability'`)).rows[0]?.value||{});
   }
   if(path==='/api/stock-history'&&request.method==='GET') {
    const project=url.searchParams.get('project'),marketplace=url.searchParams.get('marketplace');
    const from=url.searchParams.get('from'),to=url.searchParams.get('to');
    const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
    if(!['melori','droprise'].includes(project)||!['wb','ozon'].includes(marketplace)||!validDate(from)||!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>62)throw new ApiError(400,'Некорректный период или площадка');
    const priceFrom=url.searchParams.get('priceFrom') ?? from;
    if(!validDate(priceFrom)||priceFrom>from||Date.parse(from)-Date.parse(priceFrom)>45*86400000)throw new ApiError(400,'Некорректный период цен');
    const snapshots=(await pool.query('select snapshot_day::text,captured_at,payload from app_private.stock_snapshots where project=$1 and marketplace=$2 and snapshot_day between $3 and $4 order by snapshot_day',[project,marketplace,from,to])).rows;
    if(marketplace==='ozon'){
     const table=project==='melori'?'settings':'droprise_settings',prefix='ozonStockArchive:';
     const archive=(await pool.query(`select key,value from public.${table} where key between $1 and $2`,[prefix+from,prefix+to])).rows;
     const capturedDays=new Set(snapshots.map(snapshot=>snapshot.snapshot_day));
     for(const {key,value} of archive){
      const day=key.slice(prefix.length),capturedAt=value?.capturedAt;
      if(value?.source==='ozon-turnover'&&!capturedDays.has(day)&&validDate(day)&&value.periodEnd===day+'T23:59:59.999+03:00'&&Date.parse(value.periodEnd)<Date.now()&&value.availableByCode){
       snapshots.push({snapshot_day:day,captured_at:value.periodEnd,payload:value});
       continue;
      }
      const observed=Date.parse(capturedAt);
      if(!capturedDays.has(day)&&validDate(day)&&value?.source==='oz-sum-archive'&&value.availableByCode
       &&observed>=Date.parse(day+'T00:00:00+03:00')&&observed<Date.parse(day+'T20:59:00Z')){
       snapshots.push({snapshot_day:day,captured_at:capturedAt,payload:value});
      }
     }
    }
    const priceTable=marketplace==='wb'?'wb_price_snapshots':'price_snapshots';
    const prices=(await pool.query(`select snapshot_day::text,captured_at,payload from app_private.${priceTable} where project=$1 and snapshot_day between $2 and $3 order by snapshot_day`,[project,priceFrom,to])).rows;
    const logistics=marketplace==='ozon'?(await pool.query(`select accrual_day::text,updated_at,payload-'accruals' as payload from app_private.ozon_logistics_days
     where project=$1 and accrual_day between $2 and $3 and payload->>'accountId'=(select value->>'clientId'
      from ${project==='melori'?'settings':'droprise_settings'} where key='ozCfg') order by accrual_day`,[project,from,to])).rows:[];
    const logisticsDays=Object.fromEntries(logistics.map(row=>[row.accrual_day,{items:Object.fromEntries(Object.entries(row.payload.items||{}).map(([code,item])=>[code,{...logisticsPerSale(item),expenseCents:item.expenseCents,services:item.services,postings:Object.values(item.postings||{})}])),updatedAt:row.updated_at}]));
    const transitDays=marketplace==='wb' ? await transitHistory(pool,project,from,to).catch(()=>{logger.error('wb_transit_unavailable');return {};}) : url.searchParams.get('transit')==='1'
      ? await ozonTransit(pool,project,from,to).catch(()=>{logger.error('ozon_transit_unavailable');return {};}) : {};
    return json({...stockHistoryView(snapshots,marketplace),transitDays,priceDays:priceHistoryView(prices,marketplace),logisticsDays});
   }
   if(path==='/api/data/query'&&request.method==='POST') {
    const input=await request.json();
    if(readOnly&&input.operation&&input.operation!=='select')throw new ApiError(503,'Сервис временно доступен только для чтения');
    return json({data:await runQuery(pool,input,user.email)});
   }
   if(path==='/api/events'&&request.method==='GET') {
    const cursor=url.searchParams.get('since');
    if(cursor===null)return json({cursor:(await pool.query('select coalesce(max(seq),0)::text as cursor from app_private.events')).rows[0].cursor,events:[]});
    return json(await changes(pool,cursor));
   }
   throw new ApiError(404,'Не найдено');
  }catch(error){
   const code=error.status || (error.code==='23505'?409:error.code==='22P02'?400:500);
   if(code>=500)logger.error('api_error',{path:new URL(request.url).pathname,code:error.code||'internal'});
   return json({error:code===500?'Ошибка сервера. Повторите позже.':code===409&&!(error instanceof ApiError)?'Запись уже существует':code===400&&!(error instanceof ApiError)?'Некорректные данные':error.message},code);
  }
 };
}
