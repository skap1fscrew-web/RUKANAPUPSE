import {ApiError} from './data.mjs';
import {taxEntities,validTaxMonth,validTaxRate} from './tax-entities.mjs';

const settingsTable = project => project === 'droprise' ? 'droprise_settings' : 'settings';
const taxPrefix = entityId => `taxRate:${entityId}:`;
const legacyPrefix = accountId => `ozRnpTax:${accountId}:`;
const configuredRate = value => validTaxRate(value)
  ? {regime:value.regime,rate:value.rate,vatRate:value.vatRate}
  : null;

export async function loadTaxSettings(pool, month) {
  if (!validTaxMonth(month)) throw new ApiError(400,'Некорректный месяц');
  const keys = taxEntities.map(entity => taxPrefix(entity.id) + month);
  const legacyKeys = taxEntities.flatMap(entity => entity.ozon ? [legacyPrefix(entity.ozon.accountId) + month] : []);
  const {rows} = await pool.query(`
    select 'settings' as source,key,value from settings where key=any($1::text[]) or key=any($2::text[])
    union all
    select 'droprise_settings' as source,key,value from droprise_settings where key=any($2::text[])
  `,[keys,legacyKeys]);
  const saved = new Map(rows.map(({source,key,value}) => [source + ':' + key,value]));
  return Object.fromEntries(taxEntities.map((entity,index) => {
    const key = 'settings:' + keys[index];
    const legacy = entity.ozon && saved.get(settingsTable(entity.ozon.project) + ':' + legacyPrefix(entity.ozon.accountId) + month);
    return [entity.id, configuredRate(saved.has(key) ? saved.get(key) : legacy)];
  }));
}

export async function saveTaxSettings(pool, input) {
  const {month,rates} = input ?? {};
  if (!validTaxMonth(month)) throw new ApiError(400,'Некорректный месяц');
  if (!rates || typeof rates !== 'object' || Array.isArray(rates) || !Object.keys(rates).length) {
    throw new ApiError(400,'Укажите ставки для сохранения');
  }
  const updates = Object.entries(rates).map(([id,value]) => {
    if (!taxEntities.some(entity => entity.id === id)) throw new ApiError(400,'Неизвестный ИП');
    const rate = configuredRate(value);
    if (value !== null && !rate) throw new ApiError(400,'Проверьте налоговый режим и ставки');
    return {key:taxPrefix(id) + month,value:rate ?? {}};
  }).sort((a,b) => a.key.localeCompare(b.key));
  await pool.query(`
    insert into settings(key,value)
    select key,value from jsonb_to_recordset($1::jsonb) as row(key text,value jsonb)
    on conflict(key) do update set value=excluded.value,updated_at=now()
  `,[JSON.stringify(updates)]);
  return Object.fromEntries(Object.keys(rates).map(id => [id,configuredRate(rates[id])]));
}

export async function loadOzonTaxSettings(pool, project, accountId, fromMonth, toMonth) {
  const owner = taxEntities.find(({ozon}) => ozon?.project === project && ozon.accountId === accountId);
  const accountPrefix = legacyPrefix(accountId);
  const sharedPrefix = owner && taxPrefix(owner.id);
  const legacyQuery = `select right(key,7) as month,value,0 as priority from ${settingsTable(project)} where key between $1 and $2`;
  const bounds = [accountPrefix + fromMonth,accountPrefix + toMonth];
  const {rows} = sharedPrefix
    ? await pool.query(`
      ${legacyQuery}
      union all
      select right(key,7),value,1 as priority from settings where key between $3 and $4
      order by priority
    `,[...bounds, sharedPrefix + fromMonth, sharedPrefix + toMonth])
    : await pool.query(legacyQuery,bounds);
  return new Map(rows.map(({month,value}) => [month,configuredRate(value)]));
}
