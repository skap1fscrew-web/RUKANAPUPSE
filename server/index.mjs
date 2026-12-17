import {startYandexRnp} from './yandex-rnp.mjs';
import {startWbRnp} from './wb-rnp.mjs';
import {startRedemptionHistory} from './redemption-history.mjs';
import {startLogisticsHistory} from './logistics-history.mjs';
import {startPriceHistory} from './price-history.mjs';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import pg from 'pg';
import nodemailer from 'nodemailer';
import {createApp} from './app.mjs';
import {isMcpPath} from './ai-mcp-http.mjs';
import {startTransit} from './wb-transit.mjs';
import {startStockHistory} from './stock-history.mjs';
import {startInventoryHistory} from './inventory-cost.mjs';
import {startYandexStock} from './direct-stock.mjs';
import {startRatingHistory} from './rating-history.mjs';
import {startAdvertisingHistory} from './ozon-ad-history.mjs';
import {startMarketAvailability} from './market-availability.mjs';
import {startBuyerPriceHistory} from './buyer-price-history.mjs';
import {startRoiForecasts} from './roi-forecast.mjs';
import {startOzonOctoberSalesBackfill} from './ozon-october-sales-backfill.mjs';
import {startOzonBuyoutHistory} from './ozon-buyout-history.mjs';
import {startProductAbcReview} from './product-abc-review.mjs';
const port=Number(process.env.PORT||3000), origin=process.env.APP_ORIGIN;
if(!process.env.DATABASE_URL)throw new Error('Не задан DATABASE_URL');
const tls=process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
pg.types.setTypeParser(1184,value=>value);
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:tls,max:8,connectionTimeoutMillis:10000,statement_timeout:15000});
const functions=new Map();
const telegramEnabled=process.env.TELEGRAM_ENABLED==='true';
process.env.SUPABASE_URL=origin;
process.env.INTERNAL_API_URL=`http://127.0.0.1:${port}`;
process.env.SUPABASE_SERVICE_ROLE_KEY=process.env.INTERNAL_SERVICE_KEY;
const loadFunction=async name=>{if(!functions.has(name))functions.set(name,import(`./functions/${name}.mjs`).then(m=>m.default));return functions.get(name);};
const transport=process.env.SMTP_HOST?nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:process.env.SMTP_PORT==='465',requireTLS:process.env.SMTP_PORT!=='465',auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD}}):null;
const app=createApp({pool,origin,serviceKey:process.env.INTERNAL_SERVICE_KEY,readOnly:process.env.APP_READ_ONLY==='true',aiEnabled:process.env.AI_READ_API==='true',telegramEnabled,
 mcpGrantId:process.env.AI_MCP_GRANT_ID,
 sendMail:transport?(mail=>transport.sendMail({...mail,from:process.env.SMTP_FROM})):null,loadFunction});
const staticRoot=resolve(process.env.STATIC_ROOT||new URL('../dist',import.meta.url).pathname);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const server=createServer(async(req,res)=>{
 try {
  const url=new URL(req.url,origin);
  const mcp=isMcpPath(url.pathname);
  if(!mcp&&!url.pathname.startsWith('/api/')&&!url.pathname.startsWith('/functions/')&&!url.pathname.startsWith('/rest/')&&url.pathname!=='/healthz') {
   if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);res.end();return;}
   let file=resolve(staticRoot,'.'+decodeURIComponent(url.pathname));
   if(file!==staticRoot&&!file.startsWith(staticRoot+'/')){res.writeHead(404);res.end();return;}
   if(file===staticRoot||!(await stat(file).catch(()=>null))?.isFile())file=resolve(staticRoot,'index.html');
   const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':file.endsWith('index.html')?'no-cache':'public,max-age=86400','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'});res.end(req.method==='HEAD'?null:body);return;
  }
  let length=0;const chunks=[];
  for await(const chunk of req){length+=chunk.length;if(length>(mcp?65536:16*1024*1024)){res.writeHead(413);res.end();return;}chunks.push(chunk);}
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers)){if(v)headers.set(k,Array.isArray(v)?v.join(','):v);}
  const response=await app(new Request(url,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),{ip:req.socket.remoteAddress});
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"Ошибка сервера"}');}
});
server.requestTimeout=120000;server.headersTimeout=15000;
server.listen(port,'0.0.0.0',()=>console.log('AllPlugs listening on',port));
// При копировании базы задания и отправка сообщений отключены по умолчанию.
let tickRunning=false;
const timer=setInterval(async()=>{
 if(!telegramEnabled||process.env.APP_READ_ONLY==='true'||tickRunning)return;
 tickRunning=true;let connection;
 try {
  connection=await pool.connect();const {rows}=await connection.query('select pg_try_advisory_lock(74380913) as locked');
  if(rows[0].locked){try{const response=await (await loadFunction('tg-tick'))(new Request(`${origin}/functions/v1/tg-tick`,{method:'POST',headers:{'x-tick-secret':process.env.TG_WEBHOOK_SECRET||''}}));if(!response.ok)console.error('tick_response_error',response.status);}finally{await connection.query('select pg_advisory_unlock(74380913)');}}
 }catch{console.error('tick_failed');}finally{connection?.release();tickRunning=false;}
},60000);timer.unref();
if(process.env.APP_READ_ONLY!=='true') {
 for (const file of ['006-logistics-history.sql','008-ozon-finance-pilots.sql','014-finance.sql'])
  await pool.query(await readFile(new URL('./sql/'+file,import.meta.url),'utf8'));
}
const stopStockHistory=await startStockHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'&&process.env.STOCK_HISTORY_ENABLED!=='false'});
const stopTransit=process.env.APP_READ_ONLY!=='true'&&process.env.STOCK_HISTORY_ENABLED!=='false'?startTransit(pool,loadFunction):()=>{};
const stopYandexStock=process.env.APP_READ_ONLY!=='true'&&process.env.STOCK_HISTORY_ENABLED!=='false'?startYandexStock(pool):()=>{};
const stopRatingHistory=process.env.APP_READ_ONLY!=='true'?startRatingHistory(pool):()=>{};
const stopAdvertisingHistory=process.env.APP_READ_ONLY!=='true'&&process.env.AD_HISTORY_ENABLED!=='false'?startAdvertisingHistory(pool):()=>{};
const stopMarketAvailability=process.env.APP_READ_ONLY!=='true'?startMarketAvailability(pool):()=>{};
const stopBuyerPriceHistory=process.env.APP_READ_ONLY!=='true'?await startBuyerPriceHistory(pool):()=>{};
const stopYandexRnp=process.env.APP_READ_ONLY!=='true'?startYandexRnp(pool):()=>{};
const stopWbRnp=process.env.APP_READ_ONLY!=='true'?startWbRnp(pool,{loadFunction}):()=>{};
const stopRoiForecasts=startRoiForecasts(pool,{enabled:process.env.APP_READ_ONLY!=='true'});
const stopInventoryHistory=startInventoryHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'});
const stopPriceHistory=await startPriceHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'&&process.env.PRICE_HISTORY_ENABLED!=='false'});
const stopLogisticsHistory=await startLogisticsHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'&&process.env.LOGISTICS_HISTORY_ENABLED!=='false'});
const stopRedemptionHistory=await startRedemptionHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'&&process.env.REDEMPTION_HISTORY_ENABLED!=='false'});
const stopOzonOctoberSalesBackfill=startOzonOctoberSalesBackfill(pool,{enabled:origin==='https://allplugs.ru'&&process.env.APP_READ_ONLY!=='true'});
const stopOzonBuyoutHistory=await startOzonBuyoutHistory(pool,{enabled:process.env.APP_READ_ONLY!=='true'});
const stopProductAbcReview=await startProductAbcReview(pool,{enabled:process.env.APP_READ_ONLY!=='true'});
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{clearInterval(timer);stopRoiForecasts();stopWbRnp();stopYandexRnp();stopBuyerPriceHistory();stopMarketAvailability();stopStockHistory();stopTransit();stopYandexStock();stopInventoryHistory();stopPriceHistory();stopLogisticsHistory();stopRedemptionHistory();stopOzonOctoberSalesBackfill();stopOzonBuyoutHistory();stopProductAbcReview();server.close(async()=>{await pool.end();process.exit(0);});});
