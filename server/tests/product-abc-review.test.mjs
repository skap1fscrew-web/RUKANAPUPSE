import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {shiftDay} from '../redemption-history.mjs';
import {decideProductAbcReview, productAbcReviewView, readProductAbcReview, updateProductAbcReview} from '../product-abc-review.mjs';

const products = [
  {id: 'p1', code: '05524', name: 'Геймпад', wb: '101'},
  {id: 'p2', code: '05498', name: 'Наушники', wb: '102'},
  {id: 'p3', code: '06089', name: 'Коврик', wb: '103'},
];
const clock = day => new Date(day + 'T09:00:00Z');
const input = (day, counts, stock = [10, 10, 10]) => ({
  project: 'droprise',
  products,
  ozon: Array.from({length: 42}, (_, index) => {
    const date = shiftDay(day, index - 42);
    return {accountId: '738786', version: 1, day: date, capturedAt: shiftDay(date, 1) + 'T02:00:00Z',
      items: Object.fromEntries(products.map((p, index) => [p.code, {units: counts[index]}]))};
  }),
  yandex: [],
  settings: {ozonAccount: '738786', marketAvailability: {ozon: {catalogueVersion: 1, accountId: '738786',
    checkedAt: clock(day).toISOString(),
    items: Object.fromEntries(products.map((p, index) => [p.code,
      {variants: 1, available: stock[index], state: stock[index] ? 'sale' : 'off'}])),
  }}},
});
const update = (state, day, counts, stock) => updateProductAbcReview(state, input(day, counts, stock), clock(day));
const target = (state, id = 'p1') => state.offers.find(offer => offer.productId === id && offer.status === 'pending');
const category = state => state.markets.ozon.items.p1.category;
const initial = () => update({}, '2026-12-13', [100, 15, 5]);
const firstWeek = () => update(initial(), '2026-12-14', [15, 100, 5]);
const secondWeek = () => update(firstWeek(), '2026-12-21', [15, 100, 5]);

test('Два закрытых воскресных среза создают предложение, но сохраняют действующую категорию', () => {
  const first = firstWeek();
  assert.equal(first.markets.ozon.weekly.to, '2026-12-13');
  assert.equal(target(first), undefined);
  const second = secondWeek();
  const proposal = target(second);
  assert.ok(proposal);
  assert.equal(category(second), 'A');
  assert.equal(proposal.after, 'B');
  assert.equal(proposal.availableDays, 28);
  assert.equal(proposal.week, '2026-12-21');
  assert.equal(target(update(second, '2026-12-22', [15, 100, 5])).id, proposal.id);
  assert.equal(productAbcReviewView(second, '2026-12-21').markets.ozon.rows.find(row => row.id === 'p1').category, 'A');
});

test('Нет полного периода в понедельник: после догрузки берётся тот же воскресный срез', () => {
  const partial = input('2026-12-21', [15, 100, 5]);
  partial.ozon.pop();
  const initialState = firstWeek();
  const delayed = updateProductAbcReview(initialState, partial, clock('2026-12-21'));
  assert.equal(target(delayed), undefined);
  const recovered = update(delayed, '2026-12-22', [15, 100, 5]);
  assert.equal(target(recovered).to, '2026-12-20');
});

test('Подтверждённый ноль сохраняет букву, отменяет понижение и исключает оборот из доли корзины', () => {
  const proposed = secondWeek();
  const held = update(proposed, '2026-12-22', [0, 100, 5], [0, 10, 10]);
  assert.equal(category(held), 'A');
  assert.equal(target(held), undefined);
  assert.equal(held.offers.find(offer => offer.id === target(proposed).id).status, 'superseded');
  const view = productAbcReviewView(held, '2026-12-22');
  assert.equal(view.review.held.find(row => row.id === 'p1').hold, 'out');
  assert.equal(view.markets.ozon.rows.find(row => row.id === 'p1').category, 'A');
  const returned = update(held, '2027-01-04', [15, 100, 5]);
  assert.equal(returned.markets.ozon.items.p1.restockedOn, '2027-01-04');
  assert.equal(target(update(returned, '2027-01-11', [15, 100, 5])), undefined);
  const ready = update(returned, '2027-02-01', [15, 100, 5]);
  assert.equal(ready.markets.ozon.items.p1.restockedOn, null);
});

test('Товары без категории попадают в C, а сохранённая A остаётся при отсутствии на площадке', () => {
  const previous = initial();
  const items = previous.markets.ozon.items;
  items.p2.category = null;
  items.p3.category = null;
  const snapshot = input('2026-12-14', [0, 0, 0]);
  for (const product of [products[0], products[2]]) {
    snapshot.settings.marketAvailability.ozon.items[product.code] = {variants: 0, state: 'off'};
  }
  const state = updateProductAbcReview(previous, snapshot, clock('2026-12-14'));
  const {rows, groups} = productAbcReviewView(state, '2026-12-14').markets.ozon;
  assert.deepEqual(rows.map(({id, category, reason}) => [id, category, reason]), [
    ['p1', 'A', 'unlisted'], ['p2', 'C', 'zero'], ['p3', 'C', 'unlisted'],
  ]);
  assert.deepEqual(groups.C, {count: 2, units: 0});
  assert.equal(target(state), undefined);
});

test('Ручная категория сохраняется при пересчёте и смене артикула, старое предложение закрывается', () => {
  const previous = secondWeek();
  const offerId = target(previous).id;
  const market = previous.markets.ozon;
  market.items.p1.manual = {category: 'C', actor: 'owner'};
  const next = update(previous, '2026-12-28', [15, 100, 5]);
  const view = productAbcReviewView(next, '2026-12-28');
  const row = view.markets.ozon.rows.find(item => item.id === 'p1');
  assert.equal(row.category, 'C');
  assert.equal(row.automaticCategory, 'A');
  assert.equal(row.manual, true);
  assert.equal(view.markets.ozon.groups.C.count, 2);
  assert.equal(next.offers.find(offer => offer.id === offerId).status, 'superseded');
  assert.equal(target(next), undefined);
  const changed = input('2026-12-29', [15, 100, 5]);
  changed.products = changed.products.map(item => item.id === 'p1' ? {...item, code: null} : item);
  const after = updateProductAbcReview(next, changed, clock('2026-12-29'));
  const changedRow = productAbcReviewView(after, '2026-12-29').markets.ozon.rows.find(item => item.id === 'p1');
  assert.equal(changedRow.category, 'C');
  assert.equal(changedRow.automaticCategory, null);
});

test('Решение сохраняется отдельно для проекта и повтор не применяет перенос дважды', async () => {
  const db = new PGlite();
  const pool = {query: (...args) => db.query(...args),
    connect: async () => ({query: (...args) => db.query(...args), release() {}})};
  try {
    await db.exec('create schema app_private');
    await db.exec(await readFile(new URL('../sql/011-product-abc-review.sql', import.meta.url), 'utf8'));
    const state = secondWeek();
    const proposal = target(state);
    await db.query('insert into app_private.product_abc_review values ($1,$2)', ['droprise', JSON.stringify(state)]);
    await assert.rejects(decideProductAbcReview(pool, 'melori', {id:proposal.id, action:'accept', actor:'a'}), {status:404});
    const kept = await decideProductAbcReview(pool, 'droprise', {id:proposal.id, action:'keep', actor:'a'});
    assert.equal(kept.markets.ozon.rows.find(row => row.id === 'p1').category, 'A');
    const duplicate = await decideProductAbcReview(pool, 'droprise', {id:proposal.id, action:'keep', actor:'b'});
    assert.equal(duplicate.revision, kept.revision);
    await assert.rejects(decideProductAbcReview(pool, 'droprise', {id:proposal.id, action:'accept', actor:'b'}), {status:409});
    const {rows} = await db.query('select payload from app_private.product_abc_review where project=$1', ['droprise']);
    const next = update(rows[0].payload, '2026-12-28', [15, 100, 5]);
    assert.equal(target(next), undefined);
    await db.query('update app_private.product_abc_review set payload=$2 where project=$1', ['droprise', JSON.stringify(state)]);
    await decideProductAbcReview(pool, 'droprise', {id:proposal.id, action:'accept', actor:'a'});
    const stored = await readProductAbcReview(pool, 'droprise');
    assert.equal(stored.markets.ozon.rows.find(row => row.id === 'p1').category, 'B');
  } finally {
    await db.close();
  }
});
