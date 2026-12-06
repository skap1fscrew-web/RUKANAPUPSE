export const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const STAGES = {
  wait: { label: "Ожидает", color: "#94a3b8", bg: "#f1f5f9" },
  progress: { label: "В процессе", color: "#c77d1a", bg: "#fff4e5" },
  done: { label: "Готово", color: "#059669", bg: "#ecfdf5" },
};
export const STAGE_ORDER = ["wait", "progress", "done"];
export const stageOf = (job) => STAGE_ORDER.includes(job?.stage) ? job.stage : job?.done ? "done" : "wait";
export const applyStage = (job, stage) => ({ ...job, stage, done: stage === "done" });

export const mkLog = (kind, extra, by = null) => ({ id: uid(), ts: new Date().toISOString(), kind, by, ...extra });

function diffJobEvents(previous, job, author) {
  if (!previous) return [mkLog("created", {}, author)];

  const events = [];
  const from = stageOf(previous), to = stageOf(job);
  if (from !== to) {
    if (to === "done") events.push(mkLog("done", {}, author));
    else if (from === "done") events.push(mkLog("reopen", { to }, author));
    else events.push(mkLog("status", { from, to }, author));
  }
  if ((previous.priority || "") !== (job.priority || "")) events.push(mkLog("prio", { to: job.priority || "" }, author));
  if ((previous.assignee || "") !== (job.assignee || "")) events.push(mkLog("assignee", { to: job.assignee || "" }, author));
  if ((previous.date || "") !== (job.date || "")) events.push(mkLog("date", { to: job.date || "" }, author));

  const oldChecks = Array.isArray(previous.checklist) ? previous.checklist : [];
  const newChecks = Array.isArray(job.checklist) ? job.checklist : [];
  const oldById = new Map(oldChecks.map((item) => [item.id, item]));
  const newIds = new Set(newChecks.map((item) => item.id));
  for (const item of newChecks) {
    const old = oldById.get(item.id);
    if (old && !old.done && item.done && (item.text || "").trim()) {
      events.push(mkLog("sub_done", { text: item.text, cid: item.id }, author));
    }
  }
  for (const item of oldChecks) {
    if (!newIds.has(item.id) && (item.text || "").trim()) events.push(mkLog("sub_del", { text: item.text }, author));
  }
  return events;
}

export function withJobHistory(previous, job, author) {
  const events = diffJobEvents(previous, job, author);
  const log = Array.isArray(previous?.log) ? previous.log : Array.isArray(job.log) ? job.log : [];
  return { ...job, log: events.length ? [...log, ...events].slice(-500) : log };
}
