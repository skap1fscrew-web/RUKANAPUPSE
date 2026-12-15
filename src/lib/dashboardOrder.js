// В сохранённом порядке могут остаться устаревшие ключи. Новые плитки добавляем в конец.
export function dashboardOrder(ids, saved) {
  const known = Array.isArray(saved) ? saved.filter(id => ids.includes(id)) : [];
  return [...new Set([...known, ...ids])];
}

export function moveDashboard(ids, from, to, groupStart = ids.length) {
  if (groupStart > 0 && groupStart < ids.length && to >= 0 && to < ids.length) {
    to = from < groupStart ? Math.min(to, groupStart - 1) : Math.max(to, groupStart);
  }
  if (from === to || from < 0 || from >= ids.length || to < 0 || to >= ids.length) return ids;
  const next = ids.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
