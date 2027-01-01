import {moscowDay, ozonBackupStart} from './stock-history.mjs';
import {loadInventoryCostHistory} from './inventory-cost.mjs';

const projects = [
  {id:'droprise', name:'Дропрайс', table:'droprise_settings', sources:['ozon','wb','ym']},
  {id:'melori', name:'Мелори', table:'settings', sources:['ozon','wb']},
];
const sourceNames = {ozon:'Ozon', wb:'Wildberries', ym:'Яндекс Маркет'};
const reasons = {
  STOCK_DAY_ENDED:'загрузка не завершилась до конца окна',
  YM_DAY_ENDED:'загрузка не завершилась до конца окна',
  YM_CONFIG:'отсутствуют настройки доступа к нужному магазину FBY',
  MISSING_CREDENTIALS:'отсутствуют настройки доступа к API',
  COLLECTION_FAILED:'сбор данных завершился ошибкой',
  MS_NO_TOKEN:'отсутствует ключ МойСклад',
  MS_TIMEOUT:'МойСклад не ответил вовремя',
  MS_ROWS:'МойСклад вернул некорректный отчёт',
  MS_INCOMPLETE:'МойСклад вернул неполный отчёт',
  MS_QUANTITY:'МойСклад вернул некорректное количество',
  MS_RECEIPTS:'МойСклад вернул некорректные данные приёмок',
  MS_RECEIPTS_INCOMPLETE:'МойСклад вернул неполную историю приёмок',
  MS_RETRY:'исчерпаны попытки загрузки из МоегоСклада',
  FAILED:'расчёт завершился ошибкой',
};
function describeError(code) {
  const stage = /^OZON_(CATALOGUE|DETAILS|ANALYTICS)_(HTTP_\d{3}|COLLECTION_FAILED|STOCK_DAY_ENDED)$/.exec(code || '');
  if (stage) return ({CATALOGUE:'/v3/product/list',DETAILS:'/v3/product/info/list',ANALYTICS:'/v1/analytics/stocks'})[stage[1]]+' · '+describeError(stage[2]);
  const http = /^(MS_|YM_)?HTTP_(\d{3})$/.exec(code || '');
  if (http) return (http[1] === 'MS_' ? 'МойСклад: ' : '') +
    (http[2] === '429' ? 'превышен лимит запросов API (HTTP 429)' : 'API вернул HTTP ' + http[2]);
  return reasons[code] || (/^(WB|OZON|YM)_[A-Z_]+$/.test(code || '') ? 'ответ API не прошёл проверку (' + code + ')' : '');
}
function describeAttempt(attempt) {
  if (!attempt) return 'в журнале отсутствует попытка загрузки';
  if (attempt.status === 'running') return 'запуск начался, в журнале нет результата';
  return describeError(attempt.error_code) || 'в базе отсутствует полный снимок';
}
function stamp(value) {
  return new Date(value).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
}
export async function inspectInventoryNight(db, day) {
  const closeFrom = Date.parse(day + 'T20:59:00Z');
  const closeUntil = Date.parse(day + 'T21:00:00Z');
  const snapshots = (await db.query(`select project,marketplace,captured_at,payload->>'source' as source
    from app_private.stock_snapshots where snapshot_day=$1`,[day])).rows;
  const attempts = (await db.query(`select project,marketplace,status,error_code,started_at
    from app_private.stock_snapshot_attempts where snapshot_day=$1
    order by project,marketplace,started_at desc,id desc`,[day])).rows;
  const issues = [];
  let awaitingCost = false;
  for (const project of projects) {
    const configRecords = (await db.query(`select key,value from public.${project.table} where key = any($1)`,
      [['directYmStock:'+day,'directYmStockFailure','inventoryCostFailure','ownStockFailure']])).rows;
    const settings = Object.fromEntries(configRecords.map(row => [row.key,row.value]));
    const {days} = await loadInventoryCostHistory(db,project.id,day,day);
    const result = days[day], notes = [], missing = [];
    for (const source of project.sources) {
      const snapshot = source === 'ym'
        ? {captured_at:settings['directYmStock:'+day]?.capturedAt}
        : snapshots.find(row => row.project === project.id && row.marketplace === source);
      const time = Date.parse(snapshot?.captured_at);
      const minTime = source === 'ozon' && snapshot?.source === 'v1/analytics/stocks'
        ? Date.parse(ozonBackupStart(day)) : closeFrom;
      const history = attempts.filter(row => row.project === project.id && row.marketplace === source);
      const attempt = history[0];
      if (source === 'ozon') {
        const failed = history.filter(row => row.status !== 'ok' && row.started_at).reverse();
        const groups = new Map();
        for (const row of failed) {
          const reason = describeAttempt(row);
          if (!groups.has(reason)) groups.set(reason, []);
          groups.get(reason).push(new Date(row.started_at).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'}));
        }
        for (const [reason,times] of groups) notes.push('Ozon · ' + times.join(', ') + ' МСК — ' + reason + '.');
      }
      if (!(time >= minTime && time < closeUntil)) {
        missing.push(sourceNames[source]);
        const ymFailure = settings.directYmStockFailure;
        const ymReason = ymFailure?.day === day && describeError(ymFailure.code);
        const reason = source === 'ym' ? (ymReason || 'FBY-снимок за 23:59 отсутствует в базе') : describeAttempt(attempt);
        notes.push(sourceNames[source] + ' — ' + (source === 'ozon' && attempt?.started_at ? 'нет сохранённого снимка' : reason) + '.');
      } else if (time < closeFrom) {
        notes.push('Ozon — сохранён резервный снимок на ' + stamp(time) + ' МСК. ' + (attempt?.started_at ? 'Финальный снимок отсутствует.' : 'Финальный снимок: ' + describeAttempt(attempt) + '.'));
      }
    }
    const ownFailed = !result?.ownWarehouse && !result?.stock?.own;
    if (ownFailed) {
      const failure = settings.ownStockFailure;
      const cause = failure?.day === day && describeError(failure.code);
      notes.push('Наш склад — ' + (cause || 'остаток МойСклад отсутствует в базе') + '.');
    }
    if (!result?.direct || !result.items) {
      const failure = settings.inventoryCostFailure;
      const cause = failure?.day === day && describeError(failure.code);
      if (missing.length) notes.push('Себестоимость — отсутствуют снимки: ' + missing.join(', ') + '.');
      else if (ownFailed) notes.push('Себестоимость — отсутствует остаток нашего склада' + (cause ? ' (' + cause + ')' : '') + '.');
      else if (cause) notes.push('Себестоимость — ' + cause + '.');
      else {
        awaitingCost = true;
        notes.push('Себестоимость — результат отсутствует при наличии всех снимков.');
      }
    } else {
      const incomplete = new Map();
      for (const [code,item] of Object.entries(result.items)) {
        if (item.quantity <= 0 || item.average != null) continue;
        const reason = item.reason || 'результат отсутствует';
        if (!incomplete.has(reason)) incomplete.set(reason, []);
        incomplete.get(reason).push(code);
      }
      for (const [reason,codes] of incomplete) {
        notes.push('Себестоимость — ' + reason.toLowerCase() + ' (' + codes.length +
          ' арт., ' + codes.slice(0,5).join(', ') + (codes.length > 5 ? ' и другие' : '') + ').');
      }
    }
    if (notes.length) issues.push(project.name + '\n' + notes.join('\n'));
  }
  return {issues, awaitingCost};
}

export async function checkInventoryNight(pool,{day,profileId,send,preview=false,clock=()=>new Date()}){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day >= moscowDay(clock())) throw Error('INVENTORY_CHECK_INVALID_DAY');
  const db = await pool.connect();
  try {
    const {rows:[lock]} = await db.query('select pg_try_advisory_lock(74380934) as locked');
    if (!lock.locked) return {status:'locked'};
    try {
      const key = 'inventoryNightAlertSent';
      const {rows:[sent]} = await db.query('select value from public.settings where key=$1',[key]);
      if (!preview && sent?.value?.day >= day) return {status:'already_sent'};
      const {issues,awaitingCost} = await inspectInventoryNight(db,day);
      if (preview || !issues.length) return {status:preview?'preview':'complete',issues};
      const nextDay = new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
      if (awaitingCost && clock() < new Date(nextDay+'T01:00:00+03:00')) return {status:'retry'};
      if (!profileId) throw Error('INVENTORY_ALERT_PROFILE_MISSING');
      const {rows:[links]} = await db.query("select value from public.settings where key='tgLinks'");
      const chatId = links?.value?.[profileId];
      if (!Number.isSafeInteger(chatId) || chatId <= 0) throw Error('INVENTORY_ALERT_CHAT_NOT_LINKED');
      const date = day.split('-').reverse().join('.');
      const message = 'AllPlugs · Ночная проверка за '+date+'\n\n'+issues.join('\n\n')+'\n\nhttps://allplugs.ru/';
      await send(chatId,message);
      await db.query(`insert into public.settings(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value`,
        [key,JSON.stringify({day,sentAt:clock().toISOString()})]);
      return {status:'sent',issues};
    } finally { await db.query('select pg_advisory_unlock(74380934)'); }
  } finally { db.release(); }
}
