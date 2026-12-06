import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ChevronUp, Minus, MoveDiagonal2, Paperclip, Plus, X } from "lucide-react";
import { applyStage, stageOf, STAGES, STAGE_ORDER, uid, withJobHistory } from "./lib/jobState";
import { stableJson } from "./lib/stableJson";

const PROJECT_NAMES = { melori: "Мелори", droprise: "Дропрайс" };
const FIELD_LABELS = { title: "название", stage: "статус", date: "срок", checklist: "чек-лист", note: "заметки" };
const inputClass = "w-full min-w-0 rounded-lg border border-[#CBCFD8] bg-white px-2.5 py-2 text-sm text-[#1E2023] disabled:bg-[#F6F7F9]";

function jobDraft(job) {
  return {
    title: job.title ?? "",
    stage: stageOf(job),
    date: job.date ?? "",
    checklist: Array.isArray(job.checklist) ? job.checklist : [],
    note: job.note ?? "",
  };
}

function requireTask(taskId, job) {
  if (job?.id !== taskId || job.deletedAt || job.type === "op") throw new Error("Задача недоступна или удалена.");
  return job;
}

const PinnedTask = forwardRef(function PinnedTask({ task, cloud, userEmail, serverReadOnly, expanded, onExpand, onMinimize, onUnpin, prepare }, ref) {
  const { project, id: taskId } = task;
  const projectName = PROJECT_NAMES[project];
  const [base, setBase] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [size, setSize] = useState(null);
  const panel = useRef(null);
  const drag = useRef(null);
  const minimize = useRef(null);
  const tab = useRef(null);
  const moveFocus = useRef(false);
  const initialDraft = base && jobDraft(base);
  const fields = draft ? Object.keys(FIELD_LABELS).filter((key) => stableJson(draft[key]) !== stableJson(initialDraft[key])) : [];
  const dirty = fields.length > 0;
  const locked = busy || loading || serverReadOnly !== false;
  const taskTitle = draft?.title?.trim() || task.title || "Без названия";

  useImperativeHandle(ref, () => ({
    canUnpin: () => !busy && (!dirty || window.confirm("Открепить задачу и сбросить несохранённые изменения?")),
  }), [busy, dirty]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (expanded ? minimize : tab).current?.focus({ preventScroll: true });
  }, [expanded]);

  useEffect(() => {
    if (!expanded || dirty || busy) return;
    let active = true;
    setLoading(true);
    setError("");
    Promise.resolve().then(prepare).then(() => cloud.fetchJob(taskId)).then((row) => requireTask(taskId, row)).then((job) => {
      if (!active) return;
      setBase(job);
      setDraft(jobDraft(job));
    }).catch((failure) => {
      if (active) setError(failure.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
    // Загружаем при открытии или повторе. Ввод в поле не запускает загрузку.
  }, [cloud, taskId, expanded, reload]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function setField(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaved(false);
    setError("");
  }

  async function save(event) {
    event.preventDefault();
    if (locked || !dirty) return;
    if (!draft.title.trim()) {
      setError("Введите название задачи.");
      return;
    }

    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await prepare();
      const current = requireTask(taskId, await cloud.fetchJob(taskId));
      const latest = jobDraft(current);
      const conflicts = fields.filter((key) => {
        const value = stableJson(latest[key]);
        return value !== stableJson(initialDraft[key]) && value !== stableJson(draft[key]);
      });
      if (conflicts.length) {
        throw new Error("Задача изменилась в другом окне: " + conflicts.map((key) => FIELD_LABELS[key]).join(", ") + ". Черновик остался здесь.");
      }

      const changed = fields.filter((key) => stableJson(latest[key]) !== stableJson(draft[key]));
      let updated = current;
      if (changed.length) {
        let next = { ...current };
        for (const key of changed) {
          if (key === "stage") next = applyStage(next, draft.stage);
          else next[key] = key === "date" ? draft.date || null : draft[key];
        }
        updated = await cloud.updateJob(taskId, current, withJobHistory(current, next, userEmail));
        if (!updated) throw new Error("Задача изменилась во время сохранения. Повторите попытку.");
      }
      setBase(updated);
      setDraft(jobDraft(updated));
      setSaved(true);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function reloadTask() {
    if (dirty && !window.confirm("Сбросить черновик и загрузить актуальную задачу?")) return;
    setBase(null);
    setDraft(null);
    setSaved(false);
    setError("");
    setReload((count) => count + 1);
  }

  function changeExpanded(next) {
    moveFocus.current = true;
    if (next) onExpand();
    else onMinimize();
  }

  function resizePanel(width, height) {
    const { clientWidth, clientHeight } = panel.current.parentElement;
    setSize({
      width: Math.min(clientWidth, Math.max(280, width)),
      height: Math.min(clientHeight, Math.max(240, height)),
    });
  }

  function startResize(event) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const { offsetWidth, offsetHeight } = panel.current;
    const rect = panel.current.getBoundingClientRect();
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: offsetWidth,
      height: offsetHeight,
      scaleX: rect.width / offsetWidth,
      scaleY: rect.height / offsetHeight,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function dragResize(event) {
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    resizePanel(
      start.width + (start.x - event.clientX) / start.scaleX,
      start.height + (start.y - event.clientY) / start.scaleY,
    );
  }

  function resizeByKey(event) {
    const steps = { ArrowLeft: [16, 0], ArrowRight: [-16, 0], ArrowUp: [0, 16], ArrowDown: [0, -16] };
    const step = steps[event.key];
    if (!Array.isArray(step)) return;
    event.preventDefault();
    resizePanel(panel.current.offsetWidth + step[0], panel.current.offsetHeight + step[1]);
  }

  return (
    <div className="allplugs-app pinned-task-position pointer-events-none fixed inset-3 z-[125] flex items-end justify-end text-[#1E2023]">
      {!expanded ? (
        <button ref={tab} type="button" onClick={() => changeExpanded(true)} aria-expanded="false"
          className="pointer-events-auto flex w-60 max-w-full items-center gap-2 rounded-xl bg-[#1E2023] px-3 py-2.5 text-left text-sm font-semibold text-white shadow-lg"
          title={taskTitle}>
          <Paperclip size={16} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{taskTitle}</span>
          <ChevronUp size={15} className="shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <section ref={panel} aria-label="Закреплённая задача" style={size || undefined}
          className="pinned-task-panel pointer-events-auto relative flex max-h-full w-[360px] max-w-full flex-col overflow-hidden rounded-xl border border-[#CBCFD8] bg-white shadow-xl"
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.target.tagName !== "SELECT") {
              event.stopPropagation();
              changeExpanded(false);
            }
          }}>
          <button type="button" aria-label="Изменить размер задачи" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" title="Изменить размер задачи"
            className="absolute left-0 top-0 z-10 grid h-5 w-5 touch-none cursor-nwse-resize select-none place-items-center rounded text-[#636877] hover:bg-[#EBEFF3] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
            onPointerDown={startResize} onPointerMove={dragResize} onLostPointerCapture={() => { drag.current = null; }} onKeyDown={resizeByKey}>
            <MoveDiagonal2 size={12} aria-hidden="true" />
          </button>
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E0E3EA] bg-[#F6F7F9] px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">Задача
              <Paperclip size={14} className="order-first text-[#636877]" aria-hidden="true" />
              <span className="rounded-md bg-[#ECE9FC] px-2 py-1 text-xs text-[#5E43A0]">{projectName}</span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button ref={minimize} type="button" onClick={() => changeExpanded(false)} aria-label="Свернуть задачу" title="Свернуть во вкладку"
                className="grid h-8 w-8 place-items-center rounded-lg text-[#636877] hover:bg-[#EBEFF3]"><Minus size={16} /></button>
              <button type="button" onClick={onUnpin} disabled={busy} aria-label="Открепить задачу" title="Открепить задачу"
                className="grid h-8 w-8 place-items-center rounded-lg text-[#636877] hover:bg-[#EBEFF3] disabled:opacity-50"><X size={16} /></button>
            </div>
          </header>

          {!draft ? (
            <div className="min-h-0 space-y-3 overflow-y-auto p-3 text-sm">
              {error ? (
                <><p role="alert">{error}</p><button type="button" onClick={reloadTask} className="rounded-lg border border-[#CBCFD8] px-3 py-2">Повторить загрузку</button></>
              ) : <p role="status">Загружаем задачу…</p>}
            </div>
          ) : (
            <form className="flex min-h-0 grow flex-col gap-3 overflow-y-auto overscroll-contain p-3" onSubmit={save}>
              <fieldset disabled={locked} className="flex min-w-0 grow flex-col gap-3">
                <input aria-label="Название задачи" required value={draft.title} onChange={(event) => setField("title", event.target.value)}
                  className="w-full rounded-lg bg-transparent py-1 text-xl font-semibold tracking-tight" />
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#636877]">Статус
                    <select value={draft.stage} onChange={(event) => setField("stage", event.target.value)} className={inputClass}>
                      {STAGE_ORDER.map((stage) => <option value={stage} key={stage}>{STAGES[stage].label}</option>)}
                    </select>
                  </label>
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#636877]">Срок
                    <input type="date" value={draft.date} onChange={(event) => setField("date", event.target.value)} className={inputClass} />
                  </label>
                </div>
                <fieldset className="min-w-0">
                  <legend className="mb-1.5 text-sm font-semibold">
                    Чек-лист <span className="ml-1 text-xs font-medium text-[#636877]">{draft.checklist.filter((item) => item.done).length} из {draft.checklist.length}</span>
                  </legend>
                  <div className="space-y-1">
                    {draft.checklist.map((item, index) => (
                      <div key={item.id ?? index} className="flex min-w-0 items-center gap-2 rounded-lg border border-[#E0E3EA] px-2 py-1">
                        <input type="checkbox" checked={!!item.done} aria-label={item.text ? "Выполнено: " + item.text : "Выполнено, пункт " + (index + 1)}
                          onChange={(event) => setField("checklist", draft.checklist.map((entry, pos) => pos === index ? { ...entry, done: event.target.checked } : entry))}
                          className="h-4 w-4 shrink-0 accent-[#1E2023]" />
                        <input aria-label={"Пункт " + (index + 1)} value={item.text ?? ""} placeholder="Подзадача" className={"min-w-0 flex-1 bg-transparent py-1 text-sm " + (item.done ? "text-[#636877] line-through" : "")}
                          onChange={(event) => setField("checklist", draft.checklist.map((entry, pos) => pos === index ? { ...entry, text: event.target.value } : entry))} />
                        <button type="button" aria-label={"Убрать пункт " + (index + 1)} title="Убрать пункт" className="rounded-md p-1 text-[#636877] hover:bg-[#EDF0F4]"
                          onClick={() => setField("checklist", draft.checklist.filter((_, pos) => pos !== index))}><X size={14} /></button>
                      </div>
                    ))}
                  </div>
                  <button type="button" className="mt-1.5 inline-flex items-center gap-1 rounded-md py-1 text-xs font-semibold text-[#636877] hover:text-[#1E2023]"
                    onClick={() => setField("checklist", [...draft.checklist, { id: uid(), text: "", done: false }])}><Plus size={14} /> Добавить пункт</button>
                </fieldset>
                <label className="flex grow flex-col gap-1 text-xs font-semibold text-[#636877]">Заметки
                  <textarea value={draft.note} onChange={(event) => setField("note", event.target.value)} className={inputClass + " min-h-[54px] grow resize-y"} placeholder="Добавить заметку" rows={2} />
                </label>
              </fieldset>
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <div role="status" className="text-xs text-[#636877]">
                  {loading ? "Обновляем задачу…" : serverReadOnly === null ? "Проверяем доступ к редактированию…" : serverReadOnly ? "Только чтение" : saved ? "Сохранено" : dirty ? "Есть несохранённые изменения" : ""}
                  {error && !busy && <button type="button" onClick={reloadTask} className="block rounded-md py-1 underline">Загрузить актуальную версию</button>}
                </div>
                <button type="submit" disabled={locked || !dirty} className="ml-auto rounded-lg bg-[#1E2023] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {busy ? "Сохраняем…" : "Сохранить"}
                </button>
              </footer>
            </form>
          )}
        </section>
      )}
    </div>
  );
});

export default PinnedTask;
