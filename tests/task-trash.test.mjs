import test from "node:test";
import assert from "node:assert/strict";
import { collectTrashedTasks, purgeOperations, restoreTask, trashTask } from "../src/lib/taskTrash.js";

const op = {
  id: "123", name: "Проверка заявок", assignee: "p", ai: true, note: "Заметка",
  regulation: "Проверить заявки\nОтветить клиентам",
  recur: { mode: "monthly", ordinal: -1, weekday: 3 },
};
const date = "2026-12-15T10:00:00.000Z";
const other = { id: "456", name: "Проверка почты" };

test("Возврат операционной задачи после загрузки сохраняет данные и порядок", () => {
  const tasks = [op, other];
  const deleted = trashTask(tasks, op.id, "s", date);
  assert.deepEqual(deleted.filter(task => !task.deletedAt), [other]);
  assert.equal(deleted[0].deletedBy, "s");
  assert.equal(deleted[0].deletedAt, date);
  assert.deepEqual(trashTask(deleted, op.id, "another"), deleted);
  const loaded = JSON.parse(JSON.stringify(deleted));
  assert.deepEqual(restoreTask(loaded, op.id), tasks);
  assert.deepEqual(collectTrashedTasks([], restoreTask(loaded, op.id)), []);
});

test("Общая корзина сортирует по дате и различает источники с совпадающими идентификаторами", () => {
  const project = { id: op.id, title: "Новый проект", type: "project" };
  const jobs = trashTask([project], project.id, "a", "2026-12-14T09:00:00.000Z");
  const ops = trashTask([op, other], op.id, "b", date);
  const rows = collectTrashedTasks(jobs, ops);
  assert.deepEqual(rows.map(row => row.title), [op.name, project.title]);
  assert.notEqual(rows[0].trashKey, rows[1].trashKey);
  assert.equal(rows[0].isOperation, true);
  assert.equal(rows[0].deletedBy, "b");
  assert.deepEqual(restoreTask(jobs, project.id), [project]);
  assert.deepEqual(collectTrashedTasks(jobs, restoreTask(ops, op.id)), [rows[1]]);
});

test("Очистка удаляет отметки только выбранных задач в корзине, включая последнюю", () => {
  const marks = { "123": { "2026-12-10": true }, "456": { "2026-12-11": true } };
  const ops = trashTask([op, other], op.id, "s", date);
  assert.equal(purgeOperations(ops, marks, [other.id]), null);
  const next = purgeOperations(ops, marks, [op.id, other.id]);
  assert.deepEqual(next, { opTypes: [other], opDone: { "456": marks["456"] } });
  assert.equal(marks["123"]["2026-12-10"], true);
  const allDeleted = trashTask(ops, other.id, "s", date);
  assert.deepEqual(purgeOperations(allDeleted, marks, [op.id, other.id]), { opTypes: [], opDone: {} });
  assert.deepEqual(purgeOperations(allDeleted, marks, [op.id]), { opTypes: [allDeleted[1]], opDone: next.opDone });
});
