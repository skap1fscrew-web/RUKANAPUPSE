import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { runQuery } from '../data.mjs';
import { mergePurchaseBatches } from '../../src/lib/purchaseBatchMerge.js';

const key = 'purchaseBatches';
const table = 'settings';
const actor = 'test@example.test';
const base = [{ id: 'batch', name: 'Весна', items: [{ id: 'one', productId: 'p1', note: 'Исходное', qty: '5' }] }];
const notes = [{ ...base[0], items: [{ ...base[0].items[0], note: 'Проверить молнии' }] }];
const stock = [{ ...base[0], items: [{ ...base[0].items[0], qty: '6' }, { id: 'two', productId: 'p2', qty: '9' }] }];

test('Старая вкладка не может заменить закупки, параллельные правки объединяются', async () => {
  const db = new PGlite();
  const pool = {
    connect: async () => ({ query: db.query.bind(db), release() {} }),
    query: db.query.bind(db),
  };
  const write = (value, expected, purchaseEdit = {version:1, remove:[]}) => runQuery(pool, {
    table,
    operation: 'update', purchaseEdit,
    row: { value },
    filters: [
      { column: 'key', operator: 'eq', value: key },
      { column: 'value', operator: 'eq', value: JSON.stringify(expected) },
    ],
  }, actor);
  try {
    await db.exec('create table settings(key text primary key, value jsonb not null, updated_at timestamptz not null default now())');
    await db.exec("create table products(id text primary key,data jsonb); insert into products values ('p1','{}'),('p2','{}'),('p3','{}')");
    await runQuery(pool, { table, purchaseEdit:{version:1,remove:[]}, operation: 'insert', row: { key, value: base } }, actor);
    assert.equal((await write(stock, base)).length, 1);
    assert.equal((await write(notes, base)).length, 0);
    await assert.rejects(runQuery(pool, { table, operation:'upsert', row: { key, value: notes } }, actor), { status: 409 });

    const merged = mergePurchaseBatches(base, notes, stock);
    assert.equal((await write(merged, stock)).length, 1);
    const [saved] = await runQuery(pool, { table }, actor);
    assert.deepEqual(saved.value[0].items, [
      { id: 'one', productId: 'p1', note: 'Проверить молнии', qty: '6' },
      { id: 'two', productId: 'p2', qty: '9' },
    ]);
    assert.deepEqual(mergePurchaseBatches(base, notes, saved.value), saved.value);
    const three = [{...merged[0],items:[...merged[0].items,{id:'three',productId:'p3'}]}];
    await write(three,merged);
    const lost = [{...merged[0],items:[{id:'ghost',productId:'missing',qty:'70'}]}];
    await assert.rejects(write(lost,three,null), {status:409});
    await assert.rejects(write(lost,three), {status:409});
    await assert.rejects(write([],three), {status:409});
    await assert.rejects(write([{...three[0],items:[...three[0].items,...lost[0].items]}],three),{status:422});
    assert.deepEqual((await runQuery(pool,{table},actor))[0].value,three);
    assert.equal((await write(merged,three,{version:1,remove:[['batch','three','p3']]})).length,1);
  } finally { await db.close(); }
});

test('Конфликт одного примечания и удаление изменённой позиции не затирают данные', () => {
  const otherNote = [{ ...base[0], items: [{ ...base[0].items[0], note: 'Другой текст' }] }];
  assert.throws(() => mergePurchaseBatches(base, notes, otherNote), { code: 'PURCHASE_CONFLICT' });
  assert.throws(() => mergePurchaseBatches(base, [{ ...base[0], items: [] }], notes), { code: 'PURCHASE_CONFLICT' });
  const unrelated = mergePurchaseBatches(base, [{ ...base[0], items: [] }], [base[0], { id: 'other', items: [] }]);
  assert.deepEqual(unrelated, [{ ...base[0], items: [] }, { id: 'other', items: [] }]);
});
