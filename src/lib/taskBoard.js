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
