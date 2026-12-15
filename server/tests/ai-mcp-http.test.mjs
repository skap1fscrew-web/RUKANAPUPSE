import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../app.mjs';
import {issueGrant} from '../scripts/ai-access.mjs';
import {secret,sha} from '../auth.mjs';

const db=new PGlite(),origin='https://test.invalid';
const pool={query:(...args)=>db.query(...args),connect:async()=>({query:pool.query,release(){}})};
const options={origin,pool,serviceKey:secret(),aiEnabled:true,logger:{error:console.error}};
const client_id='https://chatgpt.com/oauth/client.json',redirect_uri='https://chatgpt.com/connector_platform_oauth_redirect';
const resource=origin+'/mcp',verifier=secret(),csrf=secret();
const params={client_id,redirect_uri,resource,scope:'analytics:read',state:'test-state',response_type:'code',
  code_challenge:Buffer.from(sha(verifier),'hex').toString('base64url'),code_challenge_method:'S256'};
const q='?'+new URLSearchParams(params),agree='/api/mcp/consent'+q;
const headers={cookie:'allplugs_session=reader',origin,'x-csrf-token':csrf,'content-type':'application/json'};
let app,grant;
const request=(path,init={},handler=app)=>handler(new Request(origin+path,init));
const token=(data)=>request('/api/mcp/token',{method:'POST',body:new URLSearchParams({client_id,resource,...data})});
const exchange=(code,extra)=>token({grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri,...extra});
const refresh=refresh_token=>token({grant_type:'refresh_token',refresh_token});
const rpc=(access,method='tools/list',params={},extra={})=>request('/mcp',{method:'POST',
  headers:{'content-type':'application/json',authorization:'Bearer '+access,...extra},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
const decide=(version,approve=true,extra={})=>request(agree,{method:'POST',headers:{...headers,...extra},body:JSON.stringify({approve,version})});
async function authorize(approve=true) {
  const info=await (await request(agree,{headers})).json();
  assert.equal(info.project,'Дропрайс');
  assert.equal(info.sections.length,7);
  const r=await decide(info.version,approve);
  assert.equal(r.status,200);
  const callback=new URL((await r.json()).redirect);
  assert.equal(callback.origin+callback.pathname,redirect_uri);
  assert.equal(callback.searchParams.get('iss'),origin);
  assert.equal(callback.searchParams.get('state'),params.state);
  if (!approve) assert.equal(callback.searchParams.get('error'),'access_denied');
  return callback.searchParams.get('code');
}
before(async()=>{
  for (const name of ['001-core','012-ai-read','013-ai-mcp']) await db.exec(await readFile(new URL('../sql/'+name+'.sql',import.meta.url),'utf8'));
  for (const name of ['reader','other']) {
    await db.query('insert into allowed_emails values ($1)',[name+'@test.invalid']);
    await db.query("insert into app_private.users(id,email,password_hash) values(gen_random_uuid(),$1,'dummy')",[name+'@test.invalid']);
    await db.query("insert into app_private.sessions(token_hash,user_id,csrf,expires_at) select $1,id,$2,now()+interval '1 hour' from app_private.users where email=$3",[sha(name),csrf,name+'@test.invalid']);
  }
  await db.exec(`insert into droprise_products values (gen_random_uuid(),'{"code":"009","name":"Кабель"}')`);
  grant=await issueGrant(db,{email:'reader@test.invalid',project:'droprise',markets:['ozon','wb','ym'],days:2,
    scopes:['products','stocks','purchases','tasks','summary','rnp','ads','profit']});
  app=createApp({...options,mcpGrantId:grant.id});
});
after(()=>db.close());
test('MCP требует отдельного токена и публикует метаданные OAuth',async()=>{
  assert.equal((await request('/mcp',{},createApp(options))).status,404);
  assert.equal((await request('/mcp')).status,405);
  const response=await rpc(grant.token);
  assert.equal(response.status,401);
  assert.ok(response.headers.get('www-authenticate').includes(origin+'/.well-known/oauth-protected-resource/mcp'));
  const info=await (await request('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(info.resource,resource);
  assert.deepEqual(info.authorization_servers,[origin]);
  const auth=await (await request('/.well-known/oauth-authorization-server')).json();
  assert.equal(auth.issuer,origin);
  assert.deepEqual(auth.code_challenge_methods_supported,['S256']);
  assert.ok(auth.client_id_metadata_document_supported);
});
test('Согласие только с подтверждённой сессией владельца, точным redirect и CSRF',async()=>{
  const page=await request('/api/mcp/authorize'+q);
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const html=await page.text();
  assert.ok(html.includes('Разрешить чтение')&&!html.includes(csrf));
  new Function(html.match(/<script [^>]+>([\s\S]+)<\/script>/)[1]);
  for (const overrides of [{client_id:'https://example.com'},{redirect_uri:redirect_uri+'?next=1'},{scope:'write'},
      {resource:origin},{code_challenge_method:'plain'}]) {
    assert.equal((await request('/api/mcp/authorize?'+new URLSearchParams({...params,...overrides}))).status,400);
  }
  assert.equal((await request(agree+'&scope=analytics:read',{headers})).status,400);
  assert.equal((await request(agree)).status,401);
  assert.equal((await request(agree,{headers:{cookie:'allplugs_session=other'}})).status,403);
  const {version}=await (await request(agree,{headers})).json();
  assert.equal((await decide(version,true,{origin:'https://bad.invalid'})).status,403);
  assert.equal((await decide(version,true,{'x-csrf-token':'wrong'})).status,403);
  assert.equal((await decide('wrong')).status,400);
  assert.equal(await authorize(false),null);
  assert.equal((await db.query('select * from app_private.ai_mcp_sessions')).rows.length,0);
});
test('Одноразовый PKCE, изоляция REST, чтение товара, запрет подмены проекта и записи',async()=>{
  const code=await authorize();
  for (const params of [{resource:origin},{code_verifier:secret()},{client_id:'allplugs-chatgpt'},{redirect_uri:origin}])
    assert.equal((await exchange(code,params)).status,400);
  const r=await exchange(code);
  assert.equal(r.status,200);
  const {access_token:access}=await r.json();
  assert.equal((await exchange(code)).status,400);
  assert.equal((await request('/api/ai/products?project=droprise',{headers:{authorization:'Bearer '+access}})).status,401);
  assert.equal((await rpc(access,'initialize',{}, {origin:'https://bad.invalid'})).status,403);
  assert.equal((await rpc(access,'initialize')).status,200);
  const {result:{tools}}=await (await rpc(access)).json();
  assert.equal(tools.length,7);
  assert.ok(tools.every(t=>t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  const read=async args=>(await (await rpc(access,'tools/call',{name:'allplugs_products',arguments:args})).json()).result;
  assert.equal(JSON.parse((await read({})).content[0].text).items[0].code,'009');
  assert.ok((await read({project:'melori'})).isError);
  assert.equal((await (await rpc(access,'write')).json()).error.code,-32601);
});
test('Ротация, повтор refresh, смена прав, блокировка сотрудника и отзыв',async()=>{
  const first=await (await exchange(await authorize())).json();
  const second=await (await refresh(first.refresh_token)).json();
  assert.equal((await rpc(first.access_token)).status,401);
  assert.equal((await rpc(second.access_token)).status,200);
  assert.equal((await refresh(first.refresh_token)).status,400);
  assert.equal((await rpc(second.access_token)).status,401);
  const third=await (await exchange(await authorize())).json();
  await db.exec("update app_private.users set disabled=true");
  assert.equal((await rpc(third.access_token)).status,401);
  await db.exec("update app_private.users set disabled=false; update app_private.ai_read_grants set markets=array['wb']");
  assert.equal((await rpc(third.access_token)).status,401);
  const last=await (await exchange(await authorize())).json();
  assert.equal((await rpc(last.access_token)).status,200);
  await db.exec('update app_private.ai_read_grants set revoked_at=now()');
  assert.equal((await rpc(last.access_token)).status,401);
  assert.equal((await refresh(last.refresh_token)).status,400);
});
