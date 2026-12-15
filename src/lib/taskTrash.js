export function trashTask(tasks, id, deletedBy, deletedAt = new Date().toISOString()) {
  return tasks.map(task => task.id === id && !task.deletedAt ? { ...task, deletedAt, deletedBy } : task);
}

export function restoreTask(tasks, id) {
  return tasks.map(task => {
    if (task.id !== id || !task.deletedAt) return task;
    const { deletedAt, deletedBy, ...rest } = task;
    return rest;
  });
}

// В корзине два источника. Даже при совпадении id действие относится к одной записи.
export function collectTrashedTasks(jobs, operations) {
  return [
    ...jobs.filter(job => job?.deletedAt).map(job => ({ ...job, isOperation: false, trashKey: "job:" + job.id })),
    ...operations.filter(op => op?.deletedAt).map(op => ({
      id: op.id, trashKey: "op:" + op.id, isOperation: true, title: op.name,
      deletedAt: op.deletedAt, deletedBy: op.deletedBy,
    })),
  ].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
}

// Отметки принадлежат всей серии. Удаляем их только вместе с самой серией из корзины.
export function purgeOperations(opTypes, opDone, ids) {
  const requested = new Set(ids);
  const removed = new Set(opTypes.filter(op => op?.deletedAt && requested.has(op.id)).map(op => op.id));
  if (!removed.size) return null;
  const remaining = opTypes.filter(op => !removed.has(op.id));
  const marks = { ...opDone };
  for (const id of removed) delete marks[id];
  return { opTypes: remaining, opDone: marks };
}
