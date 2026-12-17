import test from 'node:test';
import assert from 'node:assert/strict';
import {createYandexCardStockLoader,yandexTransitSnapshot} from '../yandex-card-stock.mjs';
import {YM_CAMPAIGNS, YM_CLIENT} from '../yandex-scope.mjs';

const cfg = {apiKey: 'fixture', businessId: 321};
const campaigns = YM_CAMPAIGNS.map((id, i) => ({
  id, clientId: YM_CLIENT, business: {id: 321}, placementType: i === 0 ? 'FBY' : 'FBS', apiAvailability: 'AVAILABLE',
}));

function fixture({failReturns, foreign} = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    const {pathname, searchParams} = new URL(url);
    calls.push(pathname);
    const body = options.body && JSON.parse(options.body);
    if (pathname === '/v2/campaigns') return Response.json({campaigns: foreign ? campaigns.map(row => ({...row, clientId: 999})) : campaigns});
    if (pathname.endsWith('/offers/stocks')) {
      assert.equal(pathname, '/v2/campaigns/149301840/offers/stocks');
      assert.equal(searchParams.has('limit'), false);
      assert.equal(body.archived, undefined);
      const offers = body.offerIds.includes('01234_S') ? [{offerId: '01234_S', stocks: [{type: 'FIT', count: 8}, {type: 'FREEZE', count: 2}]}] : [];
      return Response.json({result: {warehouses: [{warehouseId: 44, offers}]}});
    }
    if (pathname.endsWith('/orders')) {
      assert.deepEqual(body.campaignIds, YM_CAMPAIGNS);
      assert.deepEqual(body.statuses, ['DELIVERY', 'PICKUP']);
      const next = searchParams.has('pageToken');
      const order = next
        ? {orderId: 20, campaignId: YM_CAMPAIGNS[2], status: 'PICKUP', items: [{offerId: '01234_L', count: 2}]}
        : {orderId: 19, campaignId: YM_CAMPAIGNS[1], status: 'DELIVERY', items: [{offerId: '01234_M', count: 3, itemStatuses: [{status: 'SHIPPED', count: 2}, {status: 'CANCELLED', count: 1}]}]};
      return Response.json({orders: [order], paging: next ? {} : {nextPageToken: 'page-2'}});
    }
    const id = Number(pathname.split('/')[3]);
    assert.ok(YM_CAMPAIGNS.includes(id));
    assert.equal(searchParams.get('shipmentStatuses'), 'IN_TRANSIT');
    if (failReturns && id === YM_CAMPAIGNS[2]) return new Response('', {status: 503});
    return Response.json({result: {returns: [{id: 7, shipmentStatus: 'IN_TRANSIT', items: [{shopSku: '01234_L', count: 1}]}]}});
  };
  return {fetcher, calls};
}

test('Остатки берутся только с FBY, доставка и возвраты со всех проверенных магазинов Москвина', async () => {
  const {fetcher} = fixture();
  const load = createYandexCardStockLoader({fetcher});
  const result = await load(cfg, '01234', ['01234_S', '99999_S']);
  assert.deepEqual([result.stock, result.to, result.from], [8, 4, 3]);
});

test('Ошибка в одном магазине оставляет соответствующее направление неизвестным, чужой кабинет исключается', async () => {
  const {fetcher} = fixture({failReturns: true});
  const result = await createYandexCardStockLoader({fetcher})(cfg, '01234', ['01234_S']);
  assert.equal(result.from, null);
  assert.equal(result.stock, 8);
  const foreign = fixture({foreign: true});
  assert.equal(await createYandexCardStockLoader(foreign)(cfg, '01234'), null);
  assert.deepEqual(foreign.calls, ['/v2/campaigns']);
});

test('Запросы разных товаров используют один снимок, ноль отличается от неизвестного', async () => {
  const {fetcher, calls} = fixture({failReturns: true});
  const load = createYandexCardStockLoader({fetcher, clock: () => 0});
  const [a, b] = await Promise.all([load(cfg, '01234', ['01234_S']), load(cfg, '05678')]);
  assert.equal(calls.filter(path => path === '/v2/campaigns').length, 1);
  assert.equal(calls.filter(path => path.endsWith('/orders')).length, 2);
  assert.deepEqual([a.stock, a.to, a.from, b.stock, b.to], [8, 4, null, 0, 0]);
});

test('Снимок РНП агрегирует три магазина и исключает чужой кабинет',async()=>{
 const snapshot=await yandexTransitSnapshot(cfg,fixture().fetcher);
 assert.deepEqual(snapshot.to,{'01234':4});
 assert.deepEqual(snapshot.from,{'01234':3});
 assert.equal((await yandexTransitSnapshot(cfg,fixture({failReturns:true}).fetcher)).from,null);
 await assert.rejects(yandexTransitSnapshot(cfg,fixture({foreign:true}).fetcher),/YM_OWNER_MISMATCH/);
});
