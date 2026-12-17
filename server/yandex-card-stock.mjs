import {verifyYmCampaigns} from './yandex-scope.mjs';

const BASE = 'https://api.partner.market.yandex.ru';
const transitStatuses = ['DELIVERY', 'PICKUP'];
const baseCode = value => String(value ?? '').trim().split('_')[0];

function quantity(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('YM_QUANTITY');
  return value;
}

function add(items, sku, count) {
  const code = typeof sku === 'string' && baseCode(sku);
  if (!code) throw Error('YM_OFFER');
  items.set(code, (items.get(code) ?? 0) + quantity(count));
}

function createRequest(cfg, fetcher, signal) {
  return async (path, body) => {
    const response = await fetcher(BASE + path, {
      headers: {'Api-Key': cfg.apiKey, 'Content-Type': 'application/json'},
      signal: signal ?? AbortSignal.timeout(15_000),
      ...(body && {method: 'POST', body: JSON.stringify(body)}),
    });
    if (!response.ok) throw Error('YM_HTTP_' + response.status);
    const data = await response.json();
    if (data?.status === 'ERROR') throw Error('YM_RESPONSE');
    return data;
  };
}

async function* pages(request, path, field, params, body) {
  const seen = new Set();
  let cursor;
  do {
    const query = new URLSearchParams({...params, ...(cursor && {pageToken: cursor})});
    const data = await request(path + '?' + query, body);
    const result = data?.result ?? data;
    if (!Array.isArray(result?.[field])) throw Error('YM_PAGE');
    yield* result[field];
    cursor = result.paging?.nextPageToken;
    if (cursor && seen.has(cursor)) throw Error('YM_CURSOR');
    seen.add(cursor);
  } while (cursor);
}

export async function yandexTransitSnapshot(cfg,fetcher=fetch) {
  const request=createRequest(cfg,fetcher);
  const scope=verifyYmCampaigns(await request('/v2/campaigns?limit=100'),cfg);
  const at=new Date().toISOString();
  const {to,from}=await collectTransit(cfg,scope.map(c=>c.id),fetcher);
  return {at,to:to && Object.fromEntries(to),from:from && Object.fromEntries(from)};
}

async function collectTransit(cfg, campaignIds, fetcher) {
  const request = createRequest(cfg, fetcher, AbortSignal.timeout(35_000));
  async function collectOrders() {
    const items = new Map(), seen = new Set();
    const filters = {campaignIds, statuses: transitStatuses, fake: false};
    for await (const order of pages(request, `/v1/businesses/${cfg.businessId}/orders`, 'orders', {limit: 50}, filters)) {
      if (!campaignIds.includes(order.campaignId) || !order.orderId || seen.has(order.orderId) || !Array.isArray(order.items)) throw Error('YM_ORDER');
      seen.add(order.orderId);
      if (order.fake || !transitStatuses.includes(order.status)) continue;
      for (const item of order.items) {
        const units = item.itemStatuses?.length
          ? item.itemStatuses.filter(unit => unit.status === 'SHIPPED').reduce((total, unit) => total + quantity(unit.count), 0)
          : item.count;
        if (quantity(units) > quantity(item.count)) throw Error('YM_QUANTITY');
        add(items, item.offerId, units);
      }
    }
    return items;
  }

  async function collectReturns() {
    const items = new Map();
    for (const id of campaignIds) {
      const seen = new Set();
      const filters = {limit: 100, shipmentStatuses: 'IN_TRANSIT'};
      for await (const row of pages(request, `/v2/campaigns/${id}/returns`, 'returns', filters)) {
        if (!row.id || seen.has(row.id) || !Array.isArray(row.items)) throw Error('YM_RETURN');
        seen.add(row.id);
        if (row.shipmentStatus !== 'IN_TRANSIT') continue;
        for (const item of row.items) add(items, item.shopSku, item.count);
      }
    }
    return items;
  }

  const [to, from] = await Promise.all([collectOrders().catch(() => null), collectReturns().catch(() => null)]);
  return {to, from};
}

async function collectWarehouse(cfg, fby, offerIds, fetcher) {
  const request = createRequest(cfg, fetcher);
  const data = await request(`/v2/campaigns/${fby}/offers/stocks`, {offerIds});
  if (!Array.isArray(data?.result?.warehouses) || data.result.paging?.nextPageToken) throw Error('YM_STOCK_RESPONSE');
  const seen = new Set();
  let total = 0;
  for (const warehouse of data.result.warehouses) {
    for (const offer of warehouse.offers) {
      const key = `${warehouse.warehouseId}:${offer.offerId}`;
      if (!offerIds.includes(offer.offerId) || seen.has(key) || !Array.isArray(offer.stocks)) throw Error('YM_STOCK_OFFER');
      seen.add(key);
      const byType = new Map(offer.stocks.map(entry => [entry.type, quantity(entry.count)]));
      total += byType.get('FIT') ?? ((byType.get('AVAILABLE') ?? 0) + (byType.get('FREEZE') ?? 0));
    }
  }
  return total;
}

export function createYandexCardStockLoader({fetcher = fetch, clock = Date.now} = {}) {
  let account;
  const start = (operation, complete = result => result != null) => {
    const entry = {expiresAt: Infinity};
    entry.promise = operation().catch(() => null).then(result => {
      entry.expiresAt = clock() + (complete(result) ? 15 : 5) * 60_000;
      entry.checkedAt = clock();
      return result;
    });
    return entry;
  };
  return async (cfg, code, aliases = []) => {
    if (!cfg?.apiKey || !Number.isSafeInteger(Number(cfg.businessId)) || Number(cfg.businessId) <= 0) return null;
    if (account?.apiKey !== cfg.apiKey || account.businessId !== cfg.businessId || account.scope.expiresAt <= clock()) {
      const scope = start(async () => {
        const request = createRequest(cfg, fetcher);
        const campaigns = verifyYmCampaigns(await request('/v2/campaigns?limit=100'), cfg);
        const fby = campaigns.find(campaign => campaign.id === 149301840 && campaign.model === 'FBY')?.id;
        if (!fby) throw Error('YM_FBY');
        return {fby, campaignIds: campaigns.map(campaign => campaign.id)};
      });
      account = {apiKey: cfg.apiKey, businessId: cfg.businessId, scope, warehouse: new Map()};
    }
    const current = account;
    const scope = await current.scope.promise;
    if (!scope) return null;
    if (!current.transit || current.transit.expiresAt <= clock()) {
      current.transit = start(() => collectTransit(cfg, scope.campaignIds, fetcher), result => result?.to != null && result.from != null);
    }
    const base = baseCode(code);
    const offerIds = [...new Set([code, base, ...aliases])].filter(sku => typeof sku === 'string' && baseCode(sku) === base).sort();
    const key = JSON.stringify(offerIds);
    let warehouse = current.warehouse.get(key);
    if (!warehouse || warehouse.expiresAt <= clock()) {
      warehouse = start(() => collectWarehouse(cfg, scope.fby, offerIds, fetcher));
      current.warehouse.set(key, warehouse);
    }
    const transit = current.transit;
    const [directions, stock] = await Promise.all([transit.promise, warehouse.promise]);
    return {
      code, updatedAt: new Date(Math.min(transit.checkedAt, warehouse.checkedAt)).toISOString(),
      stock,
      to: directions?.to ? directions.to.get(base) ?? 0 : null,
      from: directions?.from ? directions.from.get(base) ?? 0 : null,
    };
  };
}
