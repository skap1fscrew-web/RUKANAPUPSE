// В сохранённом порядке могут остаться устаревшие ключи. Новые плитки добавляем в конец.
export function dashboardOrder(ids, saved) {
  const known = Array.isArray(saved) ? saved.filter(id => ids.includes(id)) : [];
  const order=[...new Set([...known, ...ids])];
  for(const id of ["marketplaceBuyouts","returns"]){
    if(!ids.includes(id)||known.includes(id)||!order.includes("realization"))continue;
    order.splice(order.indexOf(id),1);
    order.splice(order.indexOf("realization")+1,0,id);
  }
  return order;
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
