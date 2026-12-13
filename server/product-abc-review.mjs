import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {ApiError} from './data.mjs';
import {historyDay} from './history-policy.mjs';
import {calculateProductAbc, loadProductAbcInput} from './product-abc.mjs';
import {shiftDay} from './redemption-history.mjs';
import {taxEntities} from './tax-entities.mjs';

const markets = ['ozon', 'wb', 'ym'];
const categories = ['A', 'B', 'C', null];
const period = 28;
const minimumAvailableDays = 21;
const complete = report => ['ready', 'stale'].includes(report?.status);
const lower = (before, after) => categories.indexOf(after) > categories.indexOf(before);
const lastMonday = day => shiftDay(day, -(new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7);
const emptyMarket = () => ({items: {}, lastReport: null, weekly: null});
const toMap = rows => new Map((rows ?? []).map(row => [row.id, row]));
const sortedUnique = days => [...new Set(days)].sort();
const inPeriod = (day, from, to) => day >= from && day <= to;
const stockHold = item => Boolean(item.outSince || item.restockedOn);

function stockObservation(input, market, product, now) {
  const source = input.settings.marketAvailability?.[market];
  if (!source?.checkedAt || source.error || source.catalogueVersion !== 1 || market === 'ym') return null;
  const timestamp = Date.parse(source.checkedAt);
  if (!Number.isFinite(timestamp) || timestamp > now.getTime() || now.getTime() - timestamp > 12 * 3600000) return null;
  if (market === 'ozon') {
    const account = taxEntities.find(({ozon}) => ozon?.project === input.project)?.ozon.accountId;
    if (source.accountId !== account || String(input.settings.ozonAccount) !== account) return null;
  }
  const entry = source.items?.[product.code];
  if (!entry?.variants || !Number.isFinite(entry.available)) return null;
  if (market === 'wb' && (source.warning || !(now.getTime() - Date.parse(source.stockCapturedAt) < 36 * 3600000))) return null;
  const status = entry.state === 'sale' && entry.available > 0 ? 'available'
    : entry.state === 'off' && entry.available === 0 ? 'zero' : null;
  return status ? {status, at: source.checkedAt, day: historyDay(new Date(timestamp))} : null;
}

function updateAvailability(item, orderDays, stock, today) {
  const prior = item.stock;
  if (stock && (!prior || stock.at > prior.at)) {
    item.stock = stock;
    if (stock.status === 'zero' && item.category) {
      item.outSince ??= stock.day;
      item.restockedOn = null;
    } else if (stock.status === 'available' && item.outSince) {
      item.restockedOn = stock.day;
      item.outSince = null;
    }
  }
  const confirmed = stock?.status === 'available' ? [stock.day] : [];
  item.availableDays = sortedUnique([...(item.availableDays ?? []), ...orderDays, ...confirmed])
    .filter(day => day >= shiftDay(today, -70));
  if (item.restockedOn && item.availableDays.filter(day => day >= item.restockedOn && day < today).length >= period) {
    item.restockedOn = null;
  }
}

function weeklyEvidence(item, row, report) {
  const availableDays = sortedUnique([...item.availableDays, ...(row.orderDays ?? [])])
    .filter(day => inPeriod(day, report.from, report.to)).length;
  const latestOrder = sortedUnique(row.orderDays ?? []).at(-1);
  const availableRecently = Boolean(latestOrder && latestOrder >= shiftDay(report.to, -1)) ||
    (item.stock?.status === 'available' && item.stock.day >= shiftDay(report.to, -1));
  return {availableDays, availableRecently};
}

function updateWeekly(market, snapshot, previousOffers, monday, now) {
  if (snapshot?.status !== 'ready' || market.weekly?.week === monday) return;
  const previous = market.weekly;
  const next = new Map();
  for (const row of snapshot.rows) {
    const item = Object.hasOwn(market.items, row.id) ? market.items[row.id] : null;
    if (!item || item.key !== row.key || row.units == null) continue;
    const target = row.category;
    const {availableDays, availableRecently} = weeklyEvidence(item, row, snapshot);
    next.set(row.id, {key: row.key, category: target, units: row.units});
    if (item.dismissed && item.dismissed.target !== target) item.dismissed = null;
    const eligible = target !== item.category && !stockHold(item) &&
      (!lower(item.category, target) || (availableRecently && availableDays >= minimumAvailableDays));
    const existing = previousOffers.find(offer => offer.productId === row.id && offer.status === 'pending');
    if (existing && (!eligible || existing.after !== target || existing.before !== item.category || existing.key !== item.key)) {
      existing.status = 'superseded';
    }
    if (!eligible || (existing?.status === 'pending') || item.dismissed) continue;
    const last = previous?.week === shiftDay(monday, -7) &&
      Object.hasOwn(previous.items, row.id) ? previous.items[row.id] : null;
    if (!last || last.key !== row.key || (last.category ?? (last.units === 0 ? 'C' : null)) !== target) continue;
    previousOffers.push({
      id: randomUUID(), productId: row.id, key: row.key, before: item.category, after: target,
      from: snapshot.from, to: snapshot.to, week: monday, units: row.units, previousUnits: last.units,
      availableDays, status: 'pending', createdAt: now.toISOString(),
    });
  }
  for (const offer of previousOffers) {
    if (offer.status === 'pending' && !next.has(offer.productId)) offer.status = 'superseded';
  }
  market.weekly = {week: monday, from: snapshot.from, to: snapshot.to, items: Object.fromEntries(next)};
}

export function updateProductAbcReview(previous, input, now) {
  const today = historyDay(now);
  const monday = lastMonday(today);
  const raw = calculateProductAbc({...input, today});
  const weekly = monday === today ? raw : calculateProductAbc({...input, today: monday});
  const state = structuredClone(previous);
  state.markets ??= {};
  const offers = state.offers ??= [];
  let historical;
  for (const name of markets) {
    const market = state.markets[name] ??= emptyMarket();
    const report = raw.markets[name];
    market.status = report.status;
    market.covered = report.covered ?? null;
    if (complete(report)) market.lastReport = {from: report.from, to: report.to};
    const orderRows = toMap(report.rows);
    const weekRows = toMap(weekly.markets[name]?.rows);
    market.items = Object.fromEntries(input.products.flatMap(product => {
      const id = String(product.id);
      const row = orderRows.get(id);
      const key = name === 'wb' ? String(product.wb ?? '').trim() : String(product.code ?? '').trim();
      const prior = Object.hasOwn(market.items, id) ? market.items[id] : null;
      const existing = prior?.key === key ? prior : null;
      if (!key || (!existing && !row)) return [];
      const stock = stockObservation(input, name, product, now);
      let earlier;
      if (!existing && stock?.status === 'zero') {
        historical ??= calculateProductAbc({...input, today: shiftDay(today, -7)});
        const earlierReport = historical.markets[name];
        if (earlierReport?.status === 'ready') earlier = earlierReport.rows.find(entry => entry.id === id && entry.key === key && entry.units > 0);
      }
      const item = existing ?? {key, category: earlier?.category ?? row?.category ?? null,
        initialized: Boolean(earlier || row?.category)};
      if (row && item.key === row.key) {
        item.units = row.units;
        item.reason = row.reason ?? null;
        const newDefault = item.category == null && (row.reason === 'zero' || row.reason === 'unlisted');
        if (row.category && (!item.initialized || newDefault)) {
          item.category = row.category;
          item.initialized = true;
        }
      }
      item.code = product.code;
      item.name = product.name;
      updateAvailability(item, sortedUnique([...(row?.orderDays ?? []), ...(weekRows.get(id)?.orderDays ?? [])]), stock, today);
      return [[id, item]];
    }));
    const marketOffers = offers.filter(offer => offer.market === name);
    for (const offer of marketOffers) {
      if (offer.status !== 'pending') continue;
      const item = Object.hasOwn(market.items, offer.productId) ? market.items[offer.productId] : null;
      if (offer.after == null || !item || item.key !== offer.key || item.category !== offer.before || stockHold(item)) {
        offer.status = 'superseded';
      }
    }
    const length = marketOffers.length;
    updateWeekly(market, weekly.markets[name], marketOffers, monday, now);
    offers.push(...marketOffers.slice(length).map(offer => ({...offer, market: name})));
  }
  state.offers = offers.filter(offer => offer.status === 'pending' || offer.week >= shiftDay(monday, -84));
  return state;
}

export function productAbcReviewView(state, today = historyDay()) {
  const expectedTo = shiftDay(today, -1);
  const result = {};
  const held = [];
  for (const name of markets) {
    const market = state.markets?.[name];
    const groups = {A: {count: 0, units: 0}, B: {count: 0, units: 0}, C: {count: 0, units: 0}};
    const rows = Object.entries(market?.items ?? {}).map(([id, item]) => {
      const hold = item.outSince ? 'out' : item.restockedOn ? 'restocked' : null;
      const since = item.outSince || item.restockedOn;
      if (hold && item.category) held.push({id, market: name, code: item.code, name: item.name, category: item.category, hold, since});
      if (item.category) {
        groups[item.category].count++;
        if (!hold) groups[item.category].units += item.units ?? 0;
      }
      return {id, category: item.category, units: item.units ?? null, reason: item.reason, hold, since};
    }).sort((a, b) => (b.units ?? 0) - (a.units ?? 0) || a.id.localeCompare(b.id));
    const status = market?.lastReport ? (market.lastReport.to === expectedTo && market.status === 'ready' ? 'ready' : 'stale')
      : market?.status === 'unavailable' ? 'unavailable' : 'incomplete';
    result[name] = {status, covered: market?.covered ?? 0, ...market?.lastReport,
      groups, total: Object.values(groups).reduce((sum, group) => sum + group.units, 0), rows};
  }
  const offers = (state.offers ?? []).filter(offer => offer.status === 'pending' ||
    (['accept', 'keep'].includes(offer.status) && offer.week >= lastMonday(today)))
    .map(offer => {
      const item = state.markets?.[offer.market]?.items?.[offer.productId];
      return {id: offer.id, productId: offer.productId, market: offer.market, before: offer.before, after: offer.after,
        from: offer.from, to: offer.to, week: offer.week, units: offer.units, previousUnits: offer.previousUnits,
        availableDays: offer.availableDays, status: offer.status, code: item?.code, name: item?.name};
    }).sort((a, b) => b.week.localeCompare(a.week) || a.market.localeCompare(b.market) || String(a.code).localeCompare(String(b.code)));
  return {revision: state.revision ?? 0, period, expectedFrom: shiftDay(expectedTo, 1 - period), expectedTo,
    markets: result, review: {week: lastMonday(today), offers, held}};
}

async function mutate(pool, project, operation) {
  const connection = await pool.connect();
  try {
    await connection.query('begin');
    await connection.query('insert into app_private.product_abc_review(project) values ($1) on conflict do nothing', [project]);
    const {rows} = await connection.query('select payload from app_private.product_abc_review where project=$1 for update', [project]);
    const current = rows[0].payload;
    const next = operation(current);
    if (!isDeepStrictEqual(current, next)) {
      next.revision = (current.revision ?? 0) + 1;
      await connection.query('update app_private.product_abc_review set payload=$2 where project=$1', [project, JSON.stringify(next)]);
    }
    await connection.query('commit');
    return next;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally {
    connection.release();
  }
}

export async function readProductAbcReview(pool, project) {
  const {rows} = await pool.query('select payload from app_private.product_abc_review where project=$1', [project]);
  return productAbcReviewView(rows[0]?.payload ?? {});
}

export async function decideProductAbcReview(pool, project, {id, action, actor}) {
  const state = await mutate(pool, project, current => {
    const next = structuredClone(current);
    const offer = next.offers?.find(item => item.id === id);
    if (!offer) throw new ApiError(404, 'Предложение не найдено');
    if (offer.status === action) return current;
    const item = next.markets[offer.market].items[offer.productId];
    if (offer.status !== 'pending' || offer.after == null || !item || item.key !== offer.key || item.category !== offer.before || stockHold(item)) {
      throw new ApiError(409, 'Предложение изменилось. Обновите список');
    }
    offer.status = action;
    offer.decidedBy = actor;
    offer.decidedAt = new Date().toISOString();
    if (action === 'accept') {
      item.category = offer.after;
      item.dismissed = null;
    } else {
      item.dismissed = {target: offer.after};
    }
    return next;
  });
  return productAbcReviewView(state);
}

export async function startProductAbcReview(pool, {enabled = true} = {}) {
  if (!enabled) return () => {};
  await pool.query(await readFile(new URL('./sql/011-product-abc-review.sql', import.meta.url), 'utf8'));
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const project of ['droprise', 'melori']) {
        try {
          const now = new Date();
          const input = await loadProductAbcInput(pool, project, historyDay(now));
          await mutate(pool, project, current => updateProductAbcReview(current, input, now));
        } catch {
          console.error('product_abc_review_failed', project);
        }
      }
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
