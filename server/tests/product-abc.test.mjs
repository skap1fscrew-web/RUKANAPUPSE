import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {calculateProductAbc, collectWbAbcOrders, loadProductAbc, WB_ABC_ORDERS_KEY} from '../product-abc.mjs';
import {shiftDay} from '../redemption-history.mjs';

const today = '2026-12-13';
const fixture = () => {
  const days = Array.from({length: 29}, (_, index) => shiftDay(today, index - 29));
  const last = days.at(-1);
  const products = [
    {id: 'p1', code: '05524', wb: '101'},
    {id: 'p2', code: '05498', wb: '102'},
    {id: 'p3', code: '06220', wb: '103'},
    {id: 'zero', code: '05555', wb: '105'},
    {id: 'missing', code: '06666', wb: '106'},
  ];
  const counts = [80, 15, 5, 0];
  const ozon = days.map(day => ({
    day, version: 1, accountId: '738786', capturedAt: shiftDay(day, 1) + 'T02:00:00Z',
    items: day === last ? Object.fromEntries(products.slice(0, 3).map((p, index) => [p.code, {units: counts[index]}])) : {},
  }));
  const yandex = days.map(day => ({
    day, complete: true, dateBasis: 'order-created', checkedAt: shiftDay(day, 1) + 'T02:00:00Z',
    items: day === last ? Object.fromEntries(products.slice(0, 3).map((p, index) => [p.code, {orders: counts[2 - index]}])) : {},
  }));
  return {project: 'droprise', today, products, ozon, yandex, settings: {
    ozonAccount: '738786', yandexAccount: 330876903,
    marketAvailability: {ozon: {accountId: '738786', items: {'05555': {variants: 1}}}},
    wbOrdersMeta: Object.fromEntries(days.map(day => [day, shiftDay(day, 1)])),
    wbOrders: Object.fromEntries(days.flatMap(day => products.slice(0, 4)
      .map((p, index) => [p.wb + ':' + day, day === last ? [15, 80, 5, 0][index] : 0]))),
  }};
};

test('Одинаковые 28 закрытых дней, независимые корзины и границы 80/95', () => {
  const {expectedFrom, expectedTo, markets} = calculateProductAbc(fixture());
  assert.equal(expectedFrom, '2026-11-15');
  assert.equal(expectedTo, '2026-12-12');
  assert.deepEqual(markets.ozon.groups, {A: {count: 1, units: 80}, B: {count: 1, units: 15}, C: {count: 2, units: 5}});
  assert.deepEqual(Object.values(markets).map(market => market.rows.find(row => row.id === 'p1').category), ['A', 'B', 'C']);
  assert.equal(markets.wb.rows.find(row => row.id === 'zero').reason, 'zero');
  assert.equal(markets.wb.rows.find(row => row.id === 'zero').category, 'C');
  assert.equal(markets.wb.rows.find(row => row.id === 'missing').reason, 'missing');
  assert.equal(markets.ozon.rows.find(row => row.id === 'zero').units, 0);
  assert.equal(markets.ozon.rows.find(row => row.id === 'missing').units, null);
});

test('Отсутствие на площадке попадает в C, пропуски данных остаются без категории', () => {
  const input = fixture();
  input.products.push({id: 'unlisted', code: '07777'});
  input.settings.marketAvailability.ozon.items['07777'] = {variants: 0, state: 'off'};
  const {ozon} = calculateProductAbc(input).markets;
  assert.deepEqual(ozon.rows.find(row => row.id === 'unlisted'),
    {id: 'unlisted', key: '07777', units: null, reason: 'unlisted', category: 'C'});
  assert.equal(ozon.rows.find(row => row.id === 'missing').category, undefined);
  assert.deepEqual(ozon.groups.C, {count: 3, units: 5});
  assert.equal(ozon.total, 100);
});

test('Незакрытые и чужие дни не подставляются; дубли артикула не удваивают заказы', () => {
  const input = fixture();
  input.ozon.at(-1).capturedAt = '2026-12-12T20:00:00Z';
  input.yandex[10].complete = false;
  input.products.push({id: 'duplicate', code: 'x', wb: '101'});
  const {markets} = calculateProductAbc(input);
  assert.equal(markets.ozon.status, 'stale');
  assert.equal(markets.ozon.to, '2026-12-11');
  assert.deepEqual(markets.ym, {status: 'incomplete', covered: 27});
  assert.equal(markets.wb.total, 85);
  assert.equal(markets.wb.rows.find(row => row.id === 'p1').reason, 'duplicate');
  input.ozon.forEach(row => row.accountId = '2175209');
  assert.deepEqual(calculateProductAbc(input).markets.ozon, {status: 'incomplete', covered: 0});
  assert.deepEqual(calculateProductAbc({...input, project: 'melori'}).markets.ym, {status: 'unavailable'});
});

test('Фоновый сбор WB хранит полный период и принимает только счётчики запрошенных артикулов', async () => {
  const data = fixture();
  const counts = Object.fromEntries(Object.entries(data.settings.wbOrders)
    .filter(([key]) => key.startsWith('101:') && key.slice(4) >= '2026-11-15'));
  const snapshot = await collectWbAbcOrders(async request => {
    const body = await request.json();
    assert.deepEqual(body.nmIds, [101]);
    assert.equal(body.dateFrom, '2026-11-15');
    assert.equal(body.dateTo, '2026-12-12');
    return Response.json({from: body.dateFrom, to: body.dateTo, counts: {...counts, 'foreign:2026-12-12': 999}});
  }, 'test-token', [101], today);
  assert.deepEqual(snapshot.counts, counts);
  data.settings[WB_ABC_ORDERS_KEY] = snapshot;
  assert.equal(calculateProductAbc(data).markets.wb.total, 15);
  await assert.rejects(collectWbAbcOrders(async () => Response.json({
    from: snapshot.from, to: snapshot.to, counts: {},
  }), 'test-token', [101], today), /WB_ABC_INCOMPLETE/);
});

test('API читает сохранённые источники выбранного проекта без секретов и удалённых карточек', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema app_private;
      create table droprise_products(id text primary key, data jsonb);
      create table droprise_settings(key text primary key, value jsonb);
      create table app_private.ozon_buyer_price_cache(project text, key text, payload jsonb);`);
    const data = fixture();
    for (const product of [...data.products, {id: 'trash', code: '05524', deletedAt: today}]) {
      await db.query('insert into droprise_products values($1,$2)', [product.id, JSON.stringify(product)]);
    }
    for (const [key, value] of Object.entries({
      ozCfg: {clientId: '738786', apiKey: 'secret-key'},
      'ymOrderCache:v1': {clientId: 330876903},
      ...data.settings,
      ...Object.fromEntries(data.yandex.map(row => ['ymDay:' + row.day, row])),
    })) {
      await db.query('insert into droprise_settings values($1,$2)', [key, JSON.stringify(value)]);
    }
    for (const row of data.ozon) {
      await db.query('insert into app_private.ozon_buyer_price_cache values($1,$2,$3)', ['droprise', 'ozBuyerDay:' + row.day, JSON.stringify(row)]);
    }
    const actual = await loadProductAbc(db, 'droprise', today);
    assert.deepEqual(actual, calculateProductAbc(data));
    assert.ok(!JSON.stringify(actual).includes('secret-key'));
  } finally {
    await db.close();
  }
});
