import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { createProjectCloud } from "./lib/cloud";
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

export default function DetachedTask({ project, taskId, userEmail, serverReadOnly }) {
  const projectName = Object.hasOwn(PROJECT_NAMES, project) ? PROJECT_NAMES[project] : null;
  const valid = projectName && taskId && taskId.length <= 512;
  const cloud = useMemo(() => valid ? createProjectCloud(project) : null, [project, valid]);
  const [base, setBase] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const initialDraft = base && jobDraft(base);
  const fields = draft ? Object.keys(FIELD_LABELS).filter((key) => stableJson(draft[key]) !== stableJson(initialDraft[key])) : [];
  const dirty = fields.length > 0;
  const locked = busy || serverReadOnly !== false;

  useEffect(() => {
    if (!cloud) return;
    let active = true;
    cloud.fetchJob(taskId).then((row) => requireTask(taskId, row)).then((job) => {
      if (!active) return;
      setBase(job);
      setDraft(jobDraft(job));
    }).catch((failure) => {
      if (active) setError(failure.message);
    });
    return () => { active = false; };
  }, [cloud, taskId, reload]);

  useEffect(() => {
    document.title = (base?.title || "Задача") + (projectName ? " · " + projectName : "") + " · AllPlugs";
    return () => { document.title = "allplugs"; };
  }, [base, projectName]);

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

  return (
    <main className="allplugs-app mx-auto min-h-full max-w-[640px] bg-white text-[#1E2023]">
      <header className="flex items-center justify-between gap-2 border-b border-[#E0E3EA] bg-[#F6F7F9] px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">Задача
          {projectName && <span className="rounded-md bg-[#ECE9FC] px-2 py-1 text-xs text-[#5E43A0]">{projectName}</span>}
        </div>
        <button type="button" onClick={() => window.close()} aria-label="Закрыть окно задачи" title="Закрыть окно задачи"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#636877] hover:bg-[#EBEFF3]"><X size={17} /></button>
      </header>

      {!draft ? (
        <div className="space-y-3 p-4 text-sm">
          {!valid ? <p role="alert">Некорректная ссылка на задачу.</p> : error ? (
            <><p role="alert">{error}</p><button type="button" onClick={reloadTask} className="rounded-lg border border-[#CBCFD8] px-3 py-2">Повторить загрузку</button></>
          ) : <p role="status">Загружаем задачу…</p>}
        </div>
      ) : (
        <form className="space-y-4 p-4" onSubmit={save}>
          <fieldset disabled={locked} className="min-w-0 space-y-4">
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
            <label className="grid gap-1 text-xs font-semibold text-[#636877]">Заметки
              <textarea value={draft.note} onChange={(event) => setField("note", event.target.value)} className={inputClass + " min-h-[72px] resize-y"} placeholder="Добавить заметку" rows={3} />
            </label>
          </fieldset>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <footer className="flex flex-wrap items-center justify-between gap-2">
            <div role="status" className="text-xs text-[#636877]">
              {serverReadOnly === null ? "Проверяем доступ к редактированию…" : serverReadOnly ? "Только чтение" : saved ? "Сохранено" : dirty ? "Есть несохранённые изменения" : ""}
              {error && !busy && <button type="button" onClick={reloadTask} className="block rounded-md py-1 underline">Загрузить актуальную версию</button>}
            </div>
            <button type="submit" disabled={locked || !dirty} className="ml-auto rounded-lg bg-[#1E2023] px-3 py-2 text-sm font-semibold text-white disabled:opacity-45">
              {busy ? "Сохраняем…" : "Сохранить"}
            </button>
          </footer>
        </form>
      )}
    </main>
  );
}
