import {YM_CLIENT} from './yandex-scope.mjs';

const cache = new Map();
const matches = (id, code) => id === code || (!code.includes('_') && id?.startsWith(code + '_'));

export async function yandexCardUrl(cfg, code, aliases, fetcher = fetch) {
  if (!cfg?.apiKey || !/^\d+$/.test(String(cfg.businessId))) return null;
  const ids = [...new Set([code, ...aliases.filter(id => typeof id === 'string' && matches(id, code))])].slice(0,100);
  const key = JSON.stringify([cfg.businessId, ids]);
  const hit = cache.get(key);
  if (hit?.expires > Date.now()) return hit.url;
  const response = await fetcher('https://api.partner.market.yandex.ru/v2/businesses/' + cfg.businessId + '/offer-mappings', {
    method:'POST', headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({offerIds:ids}), signal:AbortSignal.timeout(4500)
  });
  if (!response.ok) throw Error('YM_LINK');
  const rows = (await response.json()).result?.offerMappings;
  if (!Array.isArray(rows)) throw Error('YM_LINK');
  let url = null;
  for (const id of ids) {
    const row = rows.find(r => r.offer?.offerId === id);
    const link = row?.showcaseUrls?.find(x => x.showcaseType === 'B2C')?.showcaseUrl;
    if (!link || !URL.canParse(link)) continue;
    const parsed = new URL(link);
    if (parsed.origin !== 'https://market.yandex.ru' || parsed.username || parsed.password) continue;
    url = parsed.href;
    break;
  }
  if (cache.size >= 1000) cache.delete(cache.keys().next().value);
  cache.set(key, {expires:Date.now()+300000,url});
  return url;
}

export async function productLinks(pool, project, code) {
  const table = project === 'melori' ? 'settings' : 'droprise_settings';
  const {rows} = await pool.query(`select p->>'sku' sku from (
    select payload from app_private.stock_snapshots
    where project=$1 and marketplace='ozon' and account_id::text=(select value->>'clientId' from ${table} where key='ozCfg')
    order by snapshot_day desc limit 1
  ) latest cross join lateral jsonb_array_elements(payload->'products') p
  where (p->>'offer_id'=$2 or split_part(p->>'offer_id','_',1)=$2) and p->>'sku' ~ '^[1-9][0-9]*$'
  order by (p->>'offer_id'=$2) desc, p->>'offer_id' limit 1`, [project,code]);
  const ozon = rows.length ? 'https://www.ozon.ru/product/'+rows[0].sku+'/' : null;
  if (project !== 'droprise') return {ozon};
  const {rows:settings} = await pool.query("select key,value from droprise_settings where key in ('ymCfg','ymCatalogue','marketAvailability')");
  const {ymCfg,ymCatalogue,marketAvailability} = Object.fromEntries(settings.map(r=>[r.key,r.value]));
  const aliases = [
    ...(ymCatalogue?.clientId===YM_CLIENT && Object.hasOwn(ymCatalogue.items||{},code) ? ymCatalogue.items[code] : []),
    ...(marketAvailability?.ym?.clientId===YM_CLIENT ? marketAvailability.ym.discovered||[] : [])
  ].map(row=>row.offerId);
  const ym = await yandexCardUrl(ymCfg,code,aliases).catch(()=>null);
  return {ozon,ym};
}
