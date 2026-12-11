import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { runQuery } from '../data.mjs';
import { mergePurchaseBatches } from '../../src/lib/purchaseBatchMerge.js';

const key = 'purchaseBatches';
const table = 'settings';
const actor = 'test@example.test';
const base = [{ id: 'batch', name: 'Весна', items: [{ id: 'one', note: 'Исходное', qty: '5' }] }];
const notes = [{ ...base[0], items: [{ ...base[0].items[0], note: 'Проверить молнии' }] }];
const stock = [{ ...base[0], items: [{ ...base[0].items[0], qty: '6' }, { id: 'two', qty: '9' }] }];

test('Старая вкладка не может заменить закупки, параллельные правки объединяются', async () => {
  const db = new PGlite();
  const pool = {
    connect: async () => ({ query: db.query.bind(db), release() {} }),
    query: db.query.bind(db),
  };
  const write = (value, expected) => runQuery(pool, {
    table,
    operation: 'update',
    row: { value },
    filters: [
      { column: 'key', operator: 'eq', value: key },
      { column: 'value', operator: 'eq', value: JSON.stringify(expected) },
    ],
  }, actor);
  try {
    await db.exec('create table settings(key text primary key, value jsonb not null, updated_at timestamptz not null default now())');
    await runQuery(pool, { table, operation: 'insert', row: { key, value: base } }, actor);
    assert.equal((await write(stock, base)).length, 1);
    assert.equal((await write(notes, base)).length, 0);
    await assert.rejects(runQuery(pool, { table, operation:'upsert', row: { key, value: notes } }, actor), { status: 409 });

    const merged = mergePurchaseBatches(base, notes, stock);
    assert.equal((await write(merged, stock)).length, 1);
    const [saved] = await runQuery(pool, { table }, actor);
    assert.deepEqual(saved.value[0].items, [
      { id: 'one', note: 'Проверить молнии', qty: '6' },
      { id: 'two', qty: '9' },
    ]);
    assert.deepEqual(mergePurchaseBatches(base, notes, saved.value), saved.value);
  } finally { await db.close(); }
});

test('Конфликт одного примечания и удаление изменённой позиции не затирают данные', () => {
  const otherNote = [{ ...base[0], items: [{ ...base[0].items[0], note: 'Другой текст' }] }];
  assert.throws(() => mergePurchaseBatches(base, notes, otherNote), { code: 'PURCHASE_CONFLICT' });
  assert.throws(() => mergePurchaseBatches(base, [{ ...base[0], items: [] }], notes), { code: 'PURCHASE_CONFLICT' });
  const unrelated = mergePurchaseBatches(base, [{ ...base[0], items: [] }], [base[0], { id: 'other', items: [] }]);
  assert.deepEqual(unrelated, [{ ...base[0], items: [] }, { id: 'other', items: [] }]);
});
