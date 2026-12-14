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
