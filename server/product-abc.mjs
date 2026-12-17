import {historyDay} from './history-policy.mjs';
import {shiftDay} from './redemption-history.mjs';
import {taxEntities} from './tax-entities.mjs';
import {YM_CLIENT} from './yandex-scope.mjs';

const period = 28;
const fallbackDays = 14;
export const WB_ABC_ORDERS_KEY = 'wbAbcOrders:v1';
const daysEnding = (to) => Array.from({length: period}, (_, index) => shiftDay(to, index + 1 - period));
const quantity = (value) => Number.isSafeInteger(value) && value >= 0;
const accountFor = (project) => taxEntities.find(({ozon}) => ozon?.project === project)?.ozon.accountId;
const closedAtCapture = (day, stamp) => Date.parse(stamp) >= Date.parse(day + 'T21:00:00Z');

function completeWindow(days, expectedTo) {
  const expected = daysEnding(expectedTo);
  for (let offset = 0; offset <= fallbackDays; offset++) {
    const window = offset === 0 ? expected : daysEnding(shiftDay(expectedTo, -offset));
    if (window.every(day => days.has(day))) return window;
  }
  return null;
}

function ranking(rows) {
  const ordered = rows.filter(row => row.units > 0)
    .sort((a, b) => b.units - a.units || a.key.localeCompare(b.key, 'ru') || a.id.localeCompare(b.id));
  const total = ordered.reduce((sum, row) => sum + row.units, 0);
  const groups = {A: {count: 0, units: 0}, B: {count: 0, units: 0}, C: {count: 0, units: 0}};
  let cumulative = 0;
  for (const row of ordered) {
    const category = cumulative * 100 < total * 80 ? 'A' : cumulative * 100 < total * 95 ? 'B' : 'C';
    row.category = category;
    cumulative += row.units;
    groups[category].count++;
    groups[category].units += row.units;
  }
  const withoutOrders = rows.filter(row => row.units === null || row.units === 0);
  groups.C.count += withoutOrders.filter(row => row.category === 'C').length;
  return {total, groups, rows: [...ordered, ...withoutOrders]};
}

function report(products, source, expectedTo, catalogue) {
  const window = completeWindow(source.days, expectedTo);
  if (!window) {
    return {status: 'incomplete', covered: daysEnding(expectedTo).filter(day => source.days.has(day)).length};
  }
  const keys = new Map();
  for (const product of products) {
    const key = source.key(product);
    if (key) keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  const rows = products.map(product => {
    const id = String(product.id);
    const key = source.key(product);
    const unavailable = reason => ({id, key, units: null, reason});
    if (!key) return unavailable('unlinked');
    if (keys.get(key) > 1) return unavailable('duplicate');
    const values = window.map(day => source.read(day, key));
    if (values.some(value => value !== undefined && !quantity(value))) return unavailable('missing');
    if (source.requireItem && !values.every(quantity)) return unavailable('missing');
    const units = values.reduce((sum, value) => sum + (value ?? 0), 0);
    if (units > 0) return {id, key, units, orderDays: window.filter((_, index) => values[index] > 0)};
    const link = catalogue?.items?.[product.code];
    if (link && !link.variants && link.state === 'off') return {...unavailable('unlisted'), category: 'C'};
    if (!source.requireItem && !link?.variants && !values.some(quantity)) return unavailable('unlinked');
    return {id, key, units: 0, reason: 'zero', category: 'C'};
  });
  const to = window.at(-1);
  return {
    status: to === expectedTo ? 'ready' : 'stale',
    from: window[0],
    to,
    ...ranking(rows),
  };
}

export function calculateProductAbc({project, products, ozon, settings, yandex, today = historyDay()}) {
  const expectedTo = shiftDay(today, -1);
  const expectedFrom = shiftDay(expectedTo, 1 - period);
  const catalogue = settings.marketAvailability ?? {};
  const account = accountFor(project);
  const codeKey = product => String(product.code ?? '').trim();
  const wbKey = product => /^\d+$/.test(String(product.wb ?? '').trim()) ? String(product.wb).trim() : '';
  const ozonDays = new Map(account && String(settings.ozonAccount) === account
    ? ozon.filter(row => row.accountId === account && row.version === 1 && row.items && closedAtCapture(row.day, row.capturedAt))
      .map(row => [row.day, row.items])
    : []);
  const wbSnapshot = settings[WB_ABC_ORDERS_KEY];
  const snapshotDays = wbSnapshot?.to && Number.isFinite(Date.parse(wbSnapshot.to))
    && wbSnapshot.from === shiftDay(wbSnapshot.to, 1 - period)
    ? daysEnding(wbSnapshot.to) : null;
  const wbDays = new Map(Object.entries(settings.wbOrdersMeta ?? {}).filter(([day, fetched]) =>
    typeof fetched === 'string' && fetched > day && fetched <= today));
  const snapshotHistory = new Map();
  for (const [day, counts] of Object.entries(wbSnapshot?.history ?? {})) {
    if (day <= expectedTo && counts && typeof counts === 'object') {
      wbDays.set(day, day);
      snapshotHistory.set(day, counts);
    }
  }
  if (snapshotDays) snapshotDays.forEach(day => wbDays.set(day, wbSnapshot.to));
  const ymDays = new Map(yandex.filter(row => row.complete && row.dateBasis === 'order-created' && row.items && closedAtCapture(row.day, row.checkedAt))
    .map(row => [row.day, row.items]));
  const scopedYm = Number(settings.yandexAccount) === YM_CLIENT;
  return {period, expectedFrom, expectedTo, markets: {
    ozon: report(products, {
      days: ozonDays, key: codeKey, read: (day, key) => ozonDays.get(day)[key]?.units,
    }, expectedTo, catalogue.ozon?.accountId === account ? catalogue.ozon : null),
    wb: report(products, {
      days: wbDays, key: wbKey, requireItem: true, read: (day, key) => {
        const index = key + ':' + day;
        if (snapshotDays?.includes(day)) return wbSnapshot.counts?.[index];
        if (snapshotHistory.has(day)) return snapshotHistory.get(day)[key];
        return settings.wbOrders?.[index];
      },
    }, expectedTo, catalogue.wb),
    ym: project === 'droprise'
      ? report(products, {
        days: scopedYm ? ymDays : new Map(), key: codeKey, read: (day, key) => ymDays.get(day)[key]?.orders,
      }, expectedTo, Number(catalogue.ym?.clientId) === YM_CLIENT ? catalogue.ym : null)
      : {status: 'unavailable'},
  }};
}

export async function loadProductAbcInput(pool, project, today = historyDay()) {
  const productTable = project === 'melori' ? 'products' : 'droprise_products';
  const settingsTable = project === 'melori' ? 'settings' : 'droprise_settings';
  const from = shiftDay(today, -period - fallbackDays);
  const to = shiftDay(today, -1);
  const [products, settings, ozon] = await Promise.all([
    pool.query(`select id, data->>'code' as code, data->>'wb' as wb from ${productTable}
      where coalesce(data->>'deletedAt', '') = ''`),
    pool.query(`select key, case
        when key = 'ozCfg' then to_jsonb(value->>'clientId')
        when key = 'ymOrderCache:v1' then to_jsonb(value->>'clientId')
        else value end as value
      from ${settingsTable}
      where key in ('ozCfg','wbOrders','wbOrdersMeta','marketAvailability','ymOrderCache:v1',$3)
        or key between $1 and $2`, ['ymDay:' + from, 'ymDay:' + to, WB_ABC_ORDERS_KEY]),
    pool.query(`select payload from app_private.ozon_buyer_price_cache
      where project = $1 and key between $2 and $3`, [project, 'ozBuyerDay:' + from, 'ozBuyerDay:' + to]),
  ]);
  const values = Object.fromEntries(settings.rows.map(({key, value}) => [key, value]));
  return {
    project, today, products: products.rows, ozon: ozon.rows.map(({payload}) => payload),
    yandex: settings.rows.filter(({key}) => key.startsWith('ymDay:')).map(({value}) => value),
    settings: {...values, ozonAccount: values.ozCfg, yandexAccount: values['ymOrderCache:v1']},
  };
}

export async function loadProductAbc(pool, project, today = historyDay()) {
  return calculateProductAbc(await loadProductAbcInput(pool, project, today));
}

export function mergeWbAbcHistory(previous, snapshot) {
  // Сводка читает этот же архив. Период ABC ограничивает только текущий снимок.
  const archived = day => /^\d{4}-\d{2}-\d{2}$/.test(day) && day < snapshot.from;
  const history = Object.fromEntries(Object.entries(previous?.history ?? {}).filter(([day]) => archived(day)));
  if (previous?.counts) for (const [key, count] of Object.entries(previous.counts)) {
    const [id, day] = key.split(':');
    if (archived(day) && /^\d+$/.test(id)) (history[day] ??= {})[id] = count;
  }
  const sellerCents = {...snapshot.sellerCents};
  for (const [key, cents] of Object.entries(previous?.sellerCents ?? {})) {
    const [,day] = key.split(':');
    if (archived(day)) sellerCents[key] = cents;
  }
  return {...snapshot, history, sellerCents};
}

export async function collectWbAbcOrders(handler, token, nmIds, today) {
  const to = shiftDay(today, -1);
  const days = daysEnding(to);
  const from = days[0];
  const response = await handler(new Request('https://internal/functions/v1/wb-orders', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({apiKey: token, dateFrom: from, dateTo: to, nmIds, includeSums: true, sellerOnly: true}),
  }));
  if (!response.ok) throw new Error('WB_ABC_HTTP_' + response.status);
  const data = await response.json();
  if (data.from !== from || data.to !== to || !data.counts) throw new Error('WB_ABC_PERIOD');
  const counts = {}, sellerCents = {};
  for (const id of nmIds) for (const day of days) {
    if (!quantity(data.counts[id+':'+day])) throw new Error('WB_ABC_INCOMPLETE');
  }
  for (const [key,count] of Object.entries(data.counts)) {
    if (!/^\d+:\d{4}-\d{2}-\d{2}$/.test(key) || !days.includes(key.split(':')[1]) || !quantity(count)) continue;
    counts[key] = count;
    if (counts[key] && data.sums?.[key+':n'] === counts[key] && data.sums[key] > 0) {
      sellerCents[key] = Math.round(data.sums[key]*100);
    }
  }
  return {from, to, counts, sellerCents};
}
