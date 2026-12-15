import test from "node:test";
import assert from "node:assert/strict";
import { isoYMD, operationGrid, operationPeriod, operationDraft, operationFromDraft, filterOperations, focusDeadlines, focusProductGroups, ganttDayAt, kanbanCount } from "../src/lib/taskBoard.js";

test("Регламент операционной задачи сохраняется отдельно от заметки и расписания", () => {
  const task = { id: "op-1", name: "Ежедневные задачи", assignee: "p", ai: true, note: "Почта ЯМ",
    recur: { mode: "monthly", ordinal: -1, weekday: 2, weekdays: [1, 3, 5] } };
  const draft = operationDraft(task);
  assert.equal(draft.regulation, "");
  const regulation = "Проверь возвраты.\n\nПередай спорные заявки старшему смены.";
  const saved = operationFromDraft({ ...draft, regulation });
  assert.deepEqual(saved, { ...task, regulation });
  const opened = operationDraft(JSON.parse(JSON.stringify(saved)));
  assert.equal(opened.regulation, regulation);
  assert.equal(operationFromDraft({ ...opened, note: "Новая заметка" }).regulation, regulation);
  assert.deepEqual(operationFromDraft({ ...opened, regulation: "" }), { ...task, regulation: "" });
});

test("Операционные задачи фильтруются по названию и исполнителю одновременно", () => {
  const ops = [
    { name: "Отзывы Ozon", assignee: "a" },
    { name: "Ответы на отзывы" },
    { name: "Остатки", assignee: "a" },
  ];
  assert.deepEqual(filterOperations(ops, [], " отЗЫВЫ "), ops.slice(0, 2));
  assert.deepEqual(filterOperations(ops, ["a"], "отзыв"), [ops[0]]);
  assert.deepEqual(filterOperations(ops, ["__none"], "отзыв"), [ops[1]]);
  assert.deepEqual(filterOperations(ops, [], "закупки"), []);
  assert.deepEqual(filterOperations(ops, [], "  "), ops);
});

test("Счётчик приоритета исключает завершённые, остальные группировки сохраняют все карточки", () => {
  const done = [{ stage: "done" }, { done: true }];
  const jobs = [...done, { stage: "progress", done: true }, { stage: "wait" }, { done: false }];
  assert.equal(kanbanCount(jobs, "priority"), 3);
  assert.equal(kanbanCount(done, "priority"), 0);
  assert.equal(kanbanCount(done, "status"), 2);
  assert.equal(kanbanCount(jobs, "label"), 5);
});

test("Гант определяет день в пределах видимой шкалы с учётом прокрутки и масштаба", () => {
  for (const days of [28, 29, 30, 31]) {
    for (const zoom of [0.7, 0.8, 0.9, 1]) {
      const left = -158.5;
      const column = 30 * zoom;
      const width = days * column;
      const rect = { left, width, right: left + width };
      assert.equal(ganttDayAt(left - 1, rect, days), null);
      assert.equal(ganttDayAt(rect.right, rect, days), null);
      for (let day = 1; day <= days; day++) {
        assert.equal(ganttDayAt(left + (day - 1) * column, rect, days), day);
        assert.equal(ganttDayAt(left + day * column - 0.1, rect, days), day);
      }
    }
  }
  assert.equal(ganttDayAt(0, null, 31), null);
  assert.equal(ganttDayAt(10, { left: 10, width: 0, right: 10 }, 31), null);
});

test("Фокус сохраняет порядок внутри сроков и оставляет задачи без даты на потом", () => {
  const jobs = [{ date: "2026-12-13" }, {}, { date: "2026-12-14" }, { date: "2026-12-16" }];
  assert.deepEqual(focusDeadlines(jobs, "2026-12-14"), {
    late: [jobs[0]], today: [jobs[2]], later: [jobs[1], jobs[3]],
  });
});

test("Поиск по коду, названию товара и задаче ограничивает состав группы", () => {
  const products = { a: { code: "0012", name: "Мышь" }, b: { code: "0043", name: "Кабель" } };
  const jobs = [{ productId: "a", title: "Фото · Мышь" }, { productId: "b", title: "Фото" }, { title: "Цена" }];
  const find = term => focusProductGroups(jobs, products, term, title => title.split(" · ")[0]);
  assert.deepEqual(find(" 0012 "), [{ title: "Фото", list: [jobs[0]] }]);
  assert.deepEqual(find("КАБЕЛЬ"), [{ title: "Фото", list: [jobs[1]] }]);
  assert.deepEqual(find("фото"), [{ title: "Фото", list: jobs.slice(0, 2) }]);
  assert.deepEqual(find("цена"), [{ title: "Цена", list: [jobs[2]] }]);
  assert.deepEqual(find("zz"), []);
});

test("Операционный Гант листает целые месяцы и короткие периоды через границу года", () => {
  const end = new Date(2026, 11, 31);
  assert.equal(operationPeriod(end, 0).length, 31);
  assert.equal(isoYMD(operationPeriod(end, 0, 1)[0]), "2027-01-01");
  assert.equal(operationPeriod(new Date(2028, 2, 31), 0, -1).length, 29);
  assert.deepEqual(operationPeriod(end, 3).map(isoYMD), ["2026-12-31","2027-01-01","2027-01-02"]);
  assert.equal(isoYMD(operationPeriod(end, 7, 1)[0]), "2027-01-07");
});

test("Отметки и итоги учитывают только дни графика, включая первый и последний понедельники", () => {
  const ops = [{id:"weekly", recur:{weekdays:[1]}}, ...[1,-1].map(ordinal =>
    ({id:String(ordinal), recur:{mode:"monthly", ordinal, weekday:1}}))];
  const done = {weekly:{"2026-12-28":true,"2027-01-01":true}, 1:{"2027-01-04":true}};
  const dates = operationPeriod(new Date(2026,11,28), 14);
  const grid = operationGrid(ops, done, dates);
  assert.deepEqual(grid.rows.map(r => r.cells[0]), [true,null,false]);
  assert.deepEqual(grid.rows.map(r => r.cells[7]), [false,true,null]);
  assert.deepEqual([grid.completed, grid.planned], [2, 4]);
  const prev = operationGrid(ops, done, dates.slice(0, 7));
  assert.deepEqual([prev.completed, prev.planned], [1, 2]);
});
