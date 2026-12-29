import {sha} from './auth.mjs';
import {ApiError} from './data.mjs';
import {historyDay} from './history-policy.mjs';
import {validOzonRnpAccrualRange} from './ozon-rnp-accruals.mjs';
import {readMetrics} from './ai-metrics.mjs';
import {readList} from './ai-lists.mjs';

import {calculator} from './ai-calculator.mjs';
import {limits,canCalculate} from './ai-calculator-fields.mjs';
const filters = {
  calculator:['code','market',...Object.keys(limits)],
  costs:['code','limit','offset'],
  products:['code','limit','offset'], tasks:['limit','offset'], purchases:['code','limit','offset'],
  stocks:['market','day','code','limit','offset'],
  summary:['market','from','to','code'], rnp:['market','from','to','code'], ads:['market','from','to','code'],
};
const invalid = () => { throw new ApiError(400,'Проверьте параметры запроса'); };
function whole(raw, fallback, min, max) {
  if (raw===undefined) return fallback;
  if (!/^\d+$/.test(raw) || +raw<min || +raw>max) invalid();
  return +raw;
}

function parameters(url, resource, grant) {
  const keys = filters[resource];
  const params = url.searchParams;
  for (const key of params.keys()) {
    if ((key!=='project' && !keys.includes(key)) || params.getAll(key).length!==1) invalid();
  }
  const {project,market,code,from,to,day,limit,offset} = Object.fromEntries(params);
  if (!grant.scopes.includes(resource) || project!==grant.project) throw new ApiError(403,'Нет доступа');
  if (keys.includes('market')) {
    if (!['ozon','wb','ym'].includes(market)) invalid();
    if (!grant.markets.includes(market) || (market==='ym' && project!=='droprise')) throw new ApiError(403,'Нет доступа');
  }
  if (code!==undefined && (!code.trim() || code!==code.trim() || code.length>100 || /[\x00-\x1f]/.test(code))) invalid();
  if(resource==='calculator'){
    if(!canCalculate(grant.scopes))throw new ApiError(403,'Нет доступа');
    if(!code||['price','targetMargin','targetRoi'].filter(k=>params.has(k)).length>1)invalid();
    const values={};
    for(const [k,max] of Object.entries(limits))if(params.has(k)){
      const raw=params.get(k);
      if(!/^\d+(?:\.\d{1,8})?$/.test(raw)||+raw>max||(['price','cost'].includes(k)&&+raw===0))invalid();
      if(market!=='ozon'&&['packaging','brand','stars'].includes(k))invalid();
      values[k]=+raw;
    }
    return {project,market,code,params:values};
  }
  if (keys.includes('from') && (!validOzonRnpAccrualRange(from,to) || to>historyDay() || from<'2000-01-01')) invalid();
  if (resource==='stocks' && (!validOzonRnpAccrualRange(day,day) || day>historyDay() || day<'2000-01-01')) invalid();
  return {project,market,code,from,to,day,limit:whole(limit,25,1,100),offset:whole(offset,0,0,100000)};
}

async function authorize(db, token) {
  const {rows} = await db.query(`
    select g.id,g.project,g.markets,g.scopes,u.email
    from app_private.ai_read_grants g join app_private.users u on u.id=g.user_id
    where g.token_hash=$1 and g.revoked_at is null and g.expires_at>now() and not u.disabled
      and exists (select 1 from public.allowed_emails a where lower(a.email)=u.email)
  `,[sha(token)]);
  return rows[0];
}

// Два одновременных отчёта на процесс оставляют соединения основному приложению.
export function createAnalyticsApi(pool,logger) {
  let active=0;
  const usage=new Map();
  return async (request,url,json,oauthGrant) => {
    const resource=url.pathname.slice('/api/ai/'.length);
    if (!Object.hasOwn(filters,resource)) return json({error:'Не найдено'},404);
    if (request.method!=='GET') return json({error:'Разрешено только чтение'},405,{Allow:'GET'});
    const denied=()=>json({error:'Нужен действующий ключ аналитики'},401,{'WWW-Authenticate':'Bearer'});
    const token=/^Bearer (ap_read_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')??'')?.[1];
    if (!token && !oauthGrant) return denied();
    if (active>=2) return json({error:'Повторите запрос позже'},429,{'Retry-After':'5'});
    active++;
    let db,grant,query,status=500;
    try {
      db=await pool.connect();
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await db.query("SET LOCAL statement_timeout = '10s'");
      grant=oauthGrant ? await oauthGrant(db) : await authorize(db,token);
      if (!grant) return denied();
      const now=Date.now();
      for (const [id,entry] of usage) if (entry.until<=now) usage.delete(id);
      const entry=usage.get(grant.id)??{count:0,until:now+60000};
      usage.set(grant.id,entry);
      if (++entry.count>30) throw new ApiError(429,'До 30 запросов в минуту');
      query=parameters(url,resource,grant);
      const {project,market,code,day,from,to}=query;
      const result=resource==='calculator'?await calculator(db,query):from ? await readMetrics(db,resource,query,grant.scopes) : await readList(db,resource,query,grant.email,grant.scopes);
      const response=json({project,market,code,day,from,to,...result});
      status=200;
      return response;
    } catch (error) {
      if (error instanceof ApiError && error.status<500) {
        status=error.status;
        return json({error:error.message},status);
      }
      logger.error('ai_read_failed',{resource,code:error.code??'internal'});
      return json({error:'Не удалось получить данные'},500);
    } finally {
      active--;
      if (db) {
        let discard=false;
        try { await db.query('ROLLBACK'); } catch { discard=true; }
        db.release(discard);
      }
      if (grant) logger.info?.('ai_read',{grant:grant.id,project:grant.project,resource,market:query?.market,
        from:query?.from,to:query?.to,day:query?.day,status});
    }
  };
}
