import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {moscowDay} from '../stock-history.mjs';
import {checkInventoryNight} from '../inventory-night-check.mjs';

const preview = process.argv.includes('--preview');
const day = process.argv.find(arg => arg.startsWith('--day='))?.slice(6)
  || moscowDay(new Date(Date.now() - 86400000));
const env = process.env;
const tls = env.PGSSL === 'true'
  ? {rejectUnauthorized:true,...(env.PGSSLROOTCERT?{ca:await readFile(env.PGSSLROOTCERT,'utf8')}:{})}
  : undefined;
if (!env.DATABASE_URL) throw Error('DATABASE_URL_MISSING');
const pool = new pg.Pool({connectionString:env.DATABASE_URL,ssl:tls,max:1,connectionTimeoutMillis:10000,statement_timeout:15000});

async function sendTelegram(chatId,text){
  const token = env.TG_BOT_TOKEN;
  if (env.TELEGRAM_ENABLED !== 'true' || !token) throw Error('INVENTORY_ALERT_TELEGRAM_DISABLED');
  const relay = env.TG_API_RELAY_URL;
  const url = relay ? relay.replace(/\/$/,'')+'/sendMessage' : 'https://api.telegram.org/bot'+token+'/sendMessage';
  let response;
  try {
    response = await fetch(url,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json',...(relay?{'x-bot-token':token}:{})},
      body:JSON.stringify({chat_id:chatId,text,link_preview_options:{is_disabled:true}}),
    });
  } catch { throw Error('INVENTORY_ALERT_TELEGRAM_UNREACHABLE'); }
  const payload = await response.json().catch(()=>null);
  if (!response.ok || !payload?.ok) throw Error('INVENTORY_ALERT_TELEGRAM_HTTP_'+response.status);
}

try {
  const {status,issues} = await checkInventoryNight(pool,{
    day,preview,profileId:env.INVENTORY_ALERT_PROFILE_ID,send:sendTelegram,
  });
  console.log('inventory_night_check',day,status);
  if (preview) for (const project of issues) console.log(project);
  if (status === 'retry' || status === 'locked') process.exitCode = 75;
} catch (error) {
  const code = error.message || '';
  console.error('inventory_night_check_failed',day,/^[A-Z_\d]+$/.test(code) ? code : 'FAILED');
  process.exitCode = 1;
} finally { await pool.end(); }
