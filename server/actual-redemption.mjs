import {historyDay} from './history-policy.mjs';

export function rate({sold,refused,returned,unknown=0}) {
  const net = sold - returned;
  const decisions = sold + refused;
  const percent = unknown || !decisions || net < 0 ? null : 100 * net / decisions;
  return {sold,refused,returned,unknown,net,decisions,percent};
}

const counts = () => ({sold:0,refused:0,returned:0,unknown:0});
export function summarize(days, codes = null) {
  const sum = counts();
  for (const day of Object.values(days)) {
    if (!day.complete) return null;
    for (const [code,item] of Object.entries(day.items)) {
      if (codes && !codes.has(code)) continue;
      for (const key of Object.keys(sum)) sum[key] += item[key];
    }
  }
  return rate(sum);
}

export function actualRedemption(buyouts, history, from, to) {
  const days = {};
  const records = Array.isArray(history?.returns) ? history.returns : null;
  for(let d=from;d<=to;d=new Date(Date.parse(d)+86400000).toISOString().slice(0,10)) {
    const sales = buyouts?.[d];
    const complete = Boolean(records && history.from<=d && history.to>=d &&
      sales && typeof sales==='object' && !Array.isArray(sales));
    const day = days[d] = {complete,items:Object.create(null)};
    if (!complete) continue;
    for(const [code,n] of Object.entries(sales)) {
      if (!code || !Number.isSafeInteger(n) || n<0) {day.complete=false;continue;}
      day.items[code] = {...counts(),sold:n};
    }
  }
  const seen = new Set();
  for(const r of records || []) {
    if (r.logistic?.technical_return_moment) continue;
    const time = Date.parse(r.logistic?.return_date);
    if (!Number.isFinite(time)) {
      for (const day of Object.values(days)) day.complete=false;
      break;
    }
    const day = days[historyDay(new Date(time))];
    if (!day?.complete) continue;
    const code = String(r.product?.offer_id || '').trim().split('_')[0];
    const qty = Number(r.product?.quantity);
    if (!r.id || !code || !Number.isSafeInteger(qty) || qty<=0) {day.complete=false;continue;}
    if (seen.has(String(r.id))) continue;
    seen.add(String(r.id));
    const reason = String(r.return_reason_name || '').trim();
    let key;
    if (/отказался при вручении/i.test(reason)) key='refused';
    else if (r.type==='ClientReturn') key='returned';
    else if (/отменил заказ|не забрал заказ|не удалось доставить|ист[её]к срок хранения/i.test(reason)) continue;
    else key='unknown';
    (day.items[code] ??= counts())[key]+=qty;
  }
  for(const day of Object.values(days)) {
    if (!day.complete) {day.items={};continue;}
    for(const [code,item] of Object.entries(day.items)) day.items[code]=rate(item);
  }
  return {days,total:summarize(days)};
}

export async function loadActualRedemption(pool,project,from,to) {
  const table = project==='melori'?'settings':project==='droprise'?'droprise_settings':null;
  if (!table) throw new Error('PROJECT');
  const {rows} = await pool.query(`
    select s.value->'buyouts' as buyouts,h.payload
    from ${table} s join ${table} cfg on cfg.key='ozCfg'
    join app_private.ozon_returns_history h on h.project=$1
      and h.payload->>'accountId'=cfg.value->>'clientId'
    where s.key='ozSum' and coalesce(s.value->>'accountId',s.value->>'clientId',cfg.value->>'clientId')=cfg.value->>'clientId'`,[project]);
  return actualRedemption(rows[0]?.buyouts,rows[0]?.payload,from,to);
}
