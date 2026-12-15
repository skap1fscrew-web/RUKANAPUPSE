import { stageOf } from "./jobState.js";

export function filterOperations(operations, assignees, search) {
  const query = search.trim().toLowerCase();
  return operations.filter(op =>
    (!assignees.length || assignees.includes(op.assignee || "__none")) &&
    (!query || String(op.name || "").toLowerCase().includes(query))
  );
}

export function kanbanCount(jobs, groupBy) {
  if (groupBy !== "priority") return jobs.length;
  return jobs.reduce((count, job) => stageOf(job) === "done" ? count : count + 1, 0);
}

// Границы и координата указателя в одной системе, с учётом масштаба и прокрутки.
export function ganttDayAt(clientX, rect, daysInMonth) {
  if (!rect || rect.width <= 0 || clientX < rect.left || clientX >= rect.right) return null;
  return Math.min(daysInMonth, Math.floor((clientX - rect.left) * daysInMonth / rect.width) + 1);
}

export function focusDeadlines(jobs, today) {
  const groups = { late: [], today: [], later: [] };
  for (const job of jobs) {
    if (job.date && job.date < today) groups.late.push(job);
    else if (job.date === today) groups.today.push(job);
    else groups.later.push(job);
  }
  return groups;
}

// Фильтруем до группировки, чтобы счётчик и действия относились только к найденным задачам.
export function focusProductGroups(jobs, productsById, search, stripSuffix) {
  const query = search.trim().toLowerCase();
  const groups = new Map();
  for (const job of jobs) {
    const product = productsById[job.productId];
    const title = stripSuffix(job.title, product?.name) || "Задача";
    if (query && ![title, product?.code, product?.name].some(value =>
      String(value ?? "").toLowerCase().includes(query)
    )) continue;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(job);
  }
  return [...groups].map(([title, list]) => ({ title, list }));
}

export const isoYMD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const normRecur = (r) => ({
  mode: r && r.mode === "monthly" ? "monthly" : "weekly",
  weekdays: r && Array.isArray(r.weekdays) ? r.weekdays : [1, 2, 3, 4, 5],
  ordinal: r && r.ordinal != null ? r.ordinal : 1,
  weekday: r && r.weekday != null ? r.weekday : 1,
});

// Регламент относится ко всей повторяющейся задаче. Отметки по дням хранятся отдельно.
export function operationDraft(op) {
  return {
    id: op.id, type: "op", title: op.name, note: op.note || "", regulation: op.regulation ?? "",
    ai: !!op.ai, recur: op.recur, assignee: op.assignee || null,
    tags: [], checklist: [], date: null, start: null, stage: "wait", done: false,
  };
}

export function operationFromDraft(job) {
  return {
    id: job.id, name: job.title, note: job.note || "", regulation: job.regulation ?? "",
    ai: !!job.ai, recur: normRecur(job.recur), assignee: job.assignee || null,
  };
}

export function occurrenceDays(recur, y, m) {
  const r = normRecur(recur);
  const dim = new Date(y, m + 1, 0).getDate();
  const out = [];
  if (r.mode === "weekly") {
    for (let d = 1; d <= dim; d++) if (r.weekdays.includes(new Date(y, m, d).getDay())) out.push(d);
  } else {
    const matches = [];
    for (let d = 1; d <= dim; d++) if (new Date(y, m, d).getDay() === r.weekday) matches.push(d);
    if (matches.length) {
      if (r.ordinal === -1) out.push(matches[matches.length - 1]);
      else if (matches[r.ordinal - 1]) out.push(matches[r.ordinal - 1]);
    }
  }
  return out;
}

// Ноль означает календарный месяц. На узком экране листаем соседние отрезки без пропусков.
export function operationPeriod(anchor, length, offset = 0) {
  const y = anchor.getFullYear(), m = anchor.getMonth();
  const first = length ? new Date(y, m, anchor.getDate() + offset * length) : new Date(y, m + offset, 1);
  const count = length || new Date(y, m + offset + 1, 0).getDate();
  return Array.from({ length: count }, (_, i) =>
    new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
}

export function operationGrid(operations, done, dates) {
  const keys = dates.map(isoYMD);
  let planned = 0, completed = 0;
  const rows = operations.map(op => {
    const months = new Map();
    const occurs = (year, month, day) => {
      const key = year * 12 + month;
      if (!months.has(key)) months.set(key, occurrenceDays(op.recur, year, month));
      return months.get(key).includes(day);
    };
    const marks = done[op.id] || {};
    const cells = dates.map((date, i) => {
      if (!occurs(date.getFullYear(), date.getMonth(), date.getDate())) return null;
      planned++;
      if (marks[keys[i]]) completed++;
      return !!marks[keys[i]];
    });
    return { op, cells };
  });
  return { rows, keys, planned, completed };
}
