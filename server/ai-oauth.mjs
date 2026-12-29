import {createHash} from 'node:crypto';
import {secret,sha,session,requireCsrf,rateLimit} from './auth.mjs';
import {consentPage} from './ai-consent.mjs';

// Закреплены публичные метаданные https://chatgpt.com/oauth/client.json.
// Никаких запросов по URL из client_id. Оба режима используют один точный callback.
const clients=['https://chatgpt.com/oauth/client.json','allplugs-chatgpt'];
const redirect='https://chatgpt.com/connector_platform_oauth_redirect';
export const scope='analytics:read';
const active=`g.revoked_at is null and g.expires_at>now() and not u.disabled
  and exists(select from public.allowed_emails a where lower(a.email)=u.email)`;
const permissions=`jsonb_build_array(g.user_id,g.project,g.markets,g.scopes,extract(epoch from g.expires_at))`;
const bound=`s.grant_id=g.id and s.permissions=${permissions} and s.expires_at>now()
  and s.scope='analytics:read' and ${active}`;
const grants='app_private.ai_read_grants g join app_private.users u on u.id=g.user_id';
const stateOf=g=>sha(JSON.stringify(g.permissions));
const labels={calculator:'Калькулятор цен и рентабельности',costs:'Себестоимость и закупочные цены',products:'Товары',stocks:'Остатки',purchases:'Закупки',tasks:'Свои задачи',summary:'Сводка',rnp:'РНП',ads:'Реклама'};

function fields(params) {
  const values=Object.fromEntries(params);
  return Object.keys(values).length===params.size ? values : {};
}

export function createOAuth({pool,origin,json,grantId}) {
  const resource=origin+'/mcp';
  const base=origin+'/api/mcp';
  const error=(error,status=400)=>json({error},status);
  const valid=p=>clients.includes(p.client_id) && p.resource===resource && (!('scope' in p)||p.scope===scope);
  function validRequest(p) {
    return valid(p) && p.redirect_uri===redirect && p.response_type==='code' && (!p.response_mode||p.response_mode==='query') &&
      p.code_challenge_method==='S256' && /^[a-zA-Z0-9_-]{43}$/.test(p.code_challenge??'') &&
      p.state && p.state.length<=2048;
  }
  async function lookup(db,token) {
    const {rows}=await db.query(`select g.id,g.project,g.scopes,g.markets,u.email from ${grants}
      join app_private.ai_mcp_sessions s on s.grant_id=g.id
      where g.id=$1 and s.access_hash=$2 and s.resource=$3 and s.access_until>now() and ${bound}`,
      [grantId,sha(token),resource]);
    return rows[0];
  }

  async function consent(req,p) {
    const user=await session(pool,req);
    if (!user) return error('login_required',401);
    const grant=(await pool.query(`select g.project,g.markets,g.scopes,g.expires_at,${permissions} as permissions
      from ${grants} where g.id=$1 and g.user_id=$2 and ${active}`,[grantId,user.id])).rows[0];
    if (!grant) return error('access_denied',403);
    const version=stateOf(grant);
    if (req.method==='GET') {
      return json({email:user.email,csrf:user.csrf,version,project:grant.project==='droprise'?'Дропрайс':'Мелори',
        markets:grant.markets.map(m=>({ozon:'Ozon',wb:'WB',ym:'Яндекс Маркет'})[m]),
        sections:Object.keys(labels).filter(k=>grant.scopes.includes(k)).map(k=>labels[k]),
        profit:grant.scopes.includes('profit'),expires:new Date(grant.expires_at).toISOString()});
    }
    requireCsrf(req,user);
    const decision=await req.json().catch(()=>null);
    if (decision?.version!==version || typeof decision.approve!=='boolean') return error('invalid_request');
    const callback=new URL(redirect);
    callback.searchParams.set('iss',origin);
    callback.searchParams.set('state',p.state);
    if (!decision.approve) callback.searchParams.set('error','access_denied');
    else {
      await rateLimit(pool,'mcp-approve:'+sha(user.id),10,5);
      const code=secret();
      await pool.query(`delete from app_private.ai_mcp_sessions
        where expires_at<=now() or (access_hash is null and code_until<=now())`);
      await pool.query(`insert into app_private.ai_mcp_sessions
        (code_hash,grant_id,permissions,client_id,resource,scope,challenge,expires_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [sha(code),grantId,JSON.stringify(grant.permissions),p.client_id,resource,scope,p.code_challenge,grant.expires_at]);
      callback.searchParams.set('code',code);
    }
    return json({redirect:callback.href});
  }

  async function exchange(req) {
    if (req.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded') return error('invalid_request');
    const p=fields(new URLSearchParams(await req.text()));
    if (!valid(p) || p.client_secret || req.headers.has('authorization')) return error('invalid_request');
    const refresh=p.grant_type==='refresh_token';
    if (!refresh && p.grant_type!=='authorization_code') return error('unsupported_grant_type');
    if (refresh ? !/^ap_rot_[\w-]{43}$/.test(p.refresh_token??'') :
        p.redirect_uri!==redirect || !/^[\w-]{43}$/.test(p.code??'') || !/^[\w.~-]{43,128}$/.test(p.code_verifier??'')) {
      return error('invalid_grant');
    }
    const match=refresh ? 's.refresh_hash=$6' :
      's.code_hash=$6 and s.access_hash is null and s.code_until>now() and s.challenge=$7';
    const access='ap_mcp_'+secret(), next='ap_rot_'+secret();
    const args=[grantId,resource,p.client_id,sha(access),sha(next),sha(refresh?p.refresh_token:p.code)];
    if (!refresh) args.push(createHash('sha256').update(p.code_verifier).digest('base64url'));
    // Условный UPDATE погашает код или refresh-токен строго один раз.
    const {rows}=await pool.query(`update app_private.ai_mcp_sessions s set
        access_hash=$4,access_until=least(g.expires_at,now()+interval '1 hour'),
        used_refresh=case when s.refresh_hash is null then s.used_refresh else array_append(s.used_refresh,s.refresh_hash) end,
        refresh_hash=$5
      from ${grants} where g.id=$1 and s.resource=$2 and s.client_id=$3 and ${match} and ${bound}
      returning ceil(extract(epoch from s.access_until-now()))::integer as seconds`,args);
    if (!rows.length) {
      if (refresh) await pool.query(`delete from app_private.ai_mcp_sessions
        where grant_id=$1 and resource=$2 and client_id=$3 and $4=any(used_refresh)`,[grantId,resource,p.client_id,args[5]]);
      return error('invalid_grant');
    }
    return json({access_token:access,token_type:'Bearer',expires_in:rows[0].seconds,refresh_token:next,scope});
  }

  async function handle(req,url) {
    const path=url.pathname;
    if (req.method==='GET') {
      if (path==='/.well-known/oauth-authorization-server') return json({
        issuer:origin,authorization_endpoint:base+'/authorize',token_endpoint:base+'/token',
        scopes_supported:[scope],response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
        token_endpoint_auth_methods_supported:['none'],client_id_metadata_document_supported:true,
        code_challenge_methods_supported:['S256'],authorization_response_iss_parameter_supported:true});
      if (path.startsWith('/.well-known/oauth-protected-resource')) return json({
        resource,resource_name:'AllPlugs',authorization_servers:[origin],bearer_methods_supported:['header'],scopes_supported:[scope]});
    }
    if (path==='/api/mcp/token' && req.method==='POST') return exchange(req);
    const p=fields(url.searchParams);
    if (!validRequest(p)) return error('invalid_request');
    if (path==='/api/mcp/authorize' && req.method==='GET') return consentPage();
    if (path==='/api/mcp/consent' && ['GET','POST'].includes(req.method)) return consent(req,p);
    return error('invalid_request',405);
  }
  return {lookup,handle};
}
