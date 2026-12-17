import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Ellipsis, History, RefreshCw, SlidersHorizontal } from "lucide-react";
import { projectTables } from "./lib/cloud";
import { timewebClient } from "./lib/timewebClient";

const prefix = "reconciliation:";
const problemStatuses = ["Открыта", "В работе", "Исправлено, ожидает проверки", "Решено", "Требует повторной проверки"];
const control = "min-h-8 min-w-0 max-w-full rounded-lg border border-[#CBCFD8] bg-white px-2.5 py-1.5 text-sm text-[#1E2023]";
const button = "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#CBCFD8] bg-white px-2.5 text-xs font-semibold text-[#636877] hover:bg-[#F6F7F9] disabled:opacity-50";
const primary = "rounded-lg bg-[#1E2023] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";
const muted = "text-xs text-[#636877]";
const oldRun = (run) => run?.status?.includes("обновления");
const periodName = (period) => new Date(period + "-02T12:00:00").toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
const displayDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split("-").reverse().join(".") : date;
const stamp = (date) => new Date(date).toLocaleString("ru-RU");
const problemKey = (row) => prefix + "problem:" + row.reconciliation_id + ":" + row.posting_number;
const runKey = (row) => prefix + "run:" + row.id;

function StatusBadge({ status }) {
  const tone = ["Закрыта", "Решено"].includes(status)
    ? "bg-emerald-50 text-emerald-800"
    : /обновления|проверки/.test(status || "") ? "bg-amber-50 text-amber-900" : "bg-[#F1F3F6] text-[#636877]";
  return <span className={"inline-flex w-fit max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold " + tone}>
    <span aria-hidden="true" className="h-1 w-1 shrink-0 rounded-full bg-current" />{status}
  </span>;
}

export default function ReconciliationBoard({ people = [], userEmail, project = "melori" }) {
  const table = projectTables(project).settings;
  const [records, setRecords] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState("runs");
  const [selected, setSelected] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [organization, setOrganization] = useState("");
  const [assignee, setAssignee] = useState("");
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState(null);
  const [comment, setComment] = useState("");
  const [history, setHistory] = useState(false);
  const [conditions, setConditions] = useState(false);
  const [closing, setClosing] = useState(null);
  const [closureNote, setClosureNote] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    const { data, error: failure } = await timewebClient.from(table).select("key,value,updated_at").like("key", prefix + "%");
    if (failure) setError("Не удалось загрузить сверки: " + failure.message);
    else setRecords(Object.fromEntries((data || []).map((row) => [row.key, row])));
    setLoading(false);
  }
  useEffect(() => {
    refresh();
    const channel = timewebClient.channel("reconciliation-board-" + project).on("postgres_changes", { event: "*", schema: "public", table }, ({ new: row, old, eventType }) => {
      const key = row?.key || old?.key;
      if (!key?.startsWith(prefix)) return;
      setRecords((current) => {
        const next = { ...current };
        if (eventType === "DELETE") delete next[key];
        else next[key] = row;
        return next;
      });
    }).subscribe();
    return () => { timewebClient.removeChannel(channel); };
  }, []);

  // Each problem has its own record. A version check prevents overwriting another employee's changes.
  async function save(key, value, previous) {
    setSaving(true);
    setError("");
    const row = { key, value, updated_at: new Date().toISOString() };
    const request = previous
      ? timewebClient.from(table).update(row).eq("key", key).eq("updated_at", previous.updated_at).select()
      : timewebClient.from(table).insert(row).select();
    const { data, error: failure } = await request;
    setSaving(false);
    if (failure || !data?.length) {
      setError("Изменения не сохранены. Обновите данные и повторите: " + (failure?.message || "запись уже изменена другим пользователем."));
      return false;
    }
    setRecords((current) => ({ ...current, [key]: data[0] }));
    return true;
  }

  const runs = Object.values(records).filter((row) => row.key.startsWith(prefix + "run:")).map((row) => row.value).sort((a, b) => a.period.localeCompare(b.period));
  const problems = Object.values(records).filter((row) => row.key.startsWith(prefix + "problem:")).map((row) => row.value);
  const runsById = new Map(runs.map((row) => [row.id, row]));
  const run = runsById.get(selected) || runs[0];
  const selectedId = run?.id;
  const registry = new Map();
  for (const item of runs) {
    if (!registry.has(item.period)) registry.set(item.period, []);
    registry.get(item.period).push(item);
  }
  const openCounts = new Map();
  let totalOpen = 0;
  for (const problem of problems) {
    if (problem.status === "Решено") continue;
    openCounts.set(problem.reconciliation_id, (openCounts.get(problem.reconciliation_id) || 0) + 1);
    totalOpen++;
  }
  const openCount = openCounts.get(selectedId) || 0;
  const singleRun = view === "runs";
  const query = search.trim().toLowerCase();
  const name = (id) => people.find((person) => person.id === id)?.name || id || "Не назначен";
  const visible = problems.filter((row) => {
    return (!singleRun || row.reconciliation_id === selectedId)
      && (!status || row.status === status)
      && (singleRun || !organization || runsById.get(row.reconciliation_id)?.organization === organization)
      && (!assignee || row.assignee === assignee)
      && (!query || (row.posting_number + " " + row.reasons).toLowerCase().includes(query));
  });
  function changeView(next) {
    setView(next);
    setHistory(false);
    setConditions(false);
    setEditor(null);
  }
  function resetFilters() {
    setStatus("");
    setOrganization("");
    setAssignee("");
    setSearch("");
  }
  function openProblem(row) {
    setEditor({ key: problemKey(row), previous: records[problemKey(row)], draft: { ...row } });
    setComment("");
  }
  async function saveProblem() {
    const draft = editor.draft;
    const changed = draft.status !== editor.previous?.value?.status;
    const value = { ...draft, verified_at: draft.status === "Решено" ? new Date().toISOString() : null, events: [...(draft.events || []), {
      at: new Date().toISOString(), by: userEmail, status: draft.status, assignee: draft.assignee || null,
      text: comment.trim(), kind: changed ? "Изменён статус" : "Обновлена запись",
    }] };
    if (await save(editor.key, value, editor.previous)) setEditor(null);
  }
  async function closeRun() {
    if (!closureNote.trim()) return;
    const target = closing.value;
    const value = { ...target, status: "Закрыта", closed_by: userEmail, closed_at: new Date().toISOString(),
      events: [...(target.events || []), { at: new Date().toISOString(), by: userEmail, text: closureNote.trim(), kind: "Исполнитель подтвердил закрытие" }] };
    if (await save(closing.key, value, closing)) { setClosing(null); setClosureNote(""); }
  }
  function selectRun(id) {
    setSelected(id);
    setHistory(false);
    setConditions(false);
    setEditor(null);
  }

  return <section className="w-full min-w-0 rounded-2xl border border-[#CBCFD8] bg-white text-[#1E2023]">
    <header className="flex flex-wrap items-center gap-2.5 border-b border-[#E0E3EA] px-3 py-2.5 sm:px-4">
      <h2 className="hidden text-base font-bold sm:block">Сверка</h2>
      <div className="inline-flex max-w-full gap-0.5 rounded-lg bg-[#EDF0F4] p-0.5" role="group" aria-label="Режим сверки">
        {[["runs", "Сверки"], ["problems", "Проблемные заказы"]].map(([key, label]) =>
          <button key={key} type="button" disabled={saving} aria-pressed={view === key} onClick={() => changeView(key)}
            className={"rounded-md px-2 py-1.5 text-xs font-semibold " + (view === key ? "bg-[#1E2023] text-white" : "text-[#636877] hover:bg-white")}>{label}</button>
        )}
      </div>
      <button type="button" disabled={loading || saving} onClick={refresh} className={button + " ml-auto w-8 px-0"}
        aria-label={loading ? "Загрузка сверок" : "Обновить список сверок"} title="Обновить список сверок из AllPlugs">
        <RefreshCw size={15} className={loading ? "motion-safe:animate-spin" : ""} />
      </button>
    </header>
    {error && <p role="alert" className="mx-3 my-2 break-words rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:mx-4">{error}</p>}
    <div className={singleRun && runs.length ? "md:grid md:grid-cols-[minmax(12rem,15rem)_minmax(0,1fr)]" : ""}>
      {singleRun && runs.length > 0 && <aside aria-label="Реестр сверок" className="min-w-0 rounded-bl-2xl border-b border-[#E0E3EA] px-3 py-2.5 md:border-b-0 md:border-r">
        <label className={"grid gap-1 md:hidden " + muted}>
          Сверка за период
          <select aria-label="Сверка за период" className={control + " w-full"} value={selectedId} disabled={saving}
            onChange={(event) => selectRun(runs.find((item) => String(item.id) === event.target.value)?.id)}>
            {runs.map((item) => <option key={item.id} value={item.id}>{periodName(item.period)} · {item.marketplace} · {item.organization}</option>)}
          </select>
        </label>
        <div className="hidden gap-2.5 md:grid">
          {[...registry].map(([period, items]) => <section key={period} aria-label={periodName(period)}>
            <h3 className={"px-2 pb-1 text-xs font-semibold capitalize " + muted}>{periodName(period)}</h3>
            <div className="grid gap-0.5">{items.map((item) =>
              <button key={item.id} type="button" disabled={saving} aria-pressed={item.id === selectedId} onClick={() => selectRun(item.id)}
                aria-label={item.organization + ", " + item.marketplace + ", " + periodName(item.period)}
                className={"grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border px-2 py-1.5 text-left leading-tight " + (item.id === selectedId ? "border-blue-200 bg-blue-50" : "border-transparent hover:bg-[#F6F7F9]")}>
                <span className="min-w-0 break-words text-[13px] font-semibold">
                  {item.organization}
                  <small className={"mt-0.5 block font-normal " + muted}>{item.marketplace}</small>
                </span>
                <span title={oldRun(item) ? "Открытые отправления по предыдущей сверке" : "Открытые отправления"}
                  className={"rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums " + (oldRun(item) ? "bg-amber-50 text-amber-900" : "bg-[#EDF0F4] text-[#636877]")}>
                  {openCounts.get(item.id) || 0}
                </span>
              </button>)}</div>
          </section>)}
        </div>
      </aside>}
      <div className="min-w-0">
        {editor ? <form aria-label="Карточка отправления" className="space-y-3 px-3 py-3 sm:px-4" onSubmit={(event) => { event.preventDefault(); if (!saving) saveProblem(); }}>
          <button autoFocus type="button" disabled={saving} onClick={() => setEditor(null)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2B5CB7] hover:underline">
            <ArrowLeft size={15} /> К отправлениям
          </button>
          <div>
            <h3 className="break-words text-base font-bold tabular-nums">{editor.draft.posting_number}</h3>
            <p className={muted}>{[editor.draft.scheme, runsById.get(editor.draft.reconciliation_id)?.marketplace, runsById.get(editor.draft.reconciliation_id)?.period].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="rounded-lg bg-[#F3F5F7] p-2.5 text-sm">
            {(editor.draft.reasons || "").split(" • ").map((reason, index) => <p key={index} className="break-words">{reason}</p>)}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={"grid gap-1 " + muted}>Статус
              <select aria-label="Статус" className={control} value={editor.draft.status} onChange={(event) => setEditor({ ...editor, draft: { ...editor.draft, status: event.target.value } })}>
                {problemStatuses.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className={"grid gap-1 " + muted}>Исполнитель
              <select aria-label="Исполнитель" className={control} value={editor.draft.assignee || ""} onChange={(event) => setEditor({ ...editor, draft: { ...editor.draft, assignee: event.target.value || null } })}>
                <option value="">Не назначен</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
          </div>
          <label className={"grid gap-1 " + muted}>Решение / результат проверки
            <textarea rows={2} className={control} value={editor.draft.resolution || ""} onChange={(event) => setEditor({ ...editor, draft: { ...editor.draft, resolution: event.target.value } })} />
          </label>
          <label className={"grid gap-1 " + muted}>Комментарий
            <textarea rows={2} className={control} value={comment} onChange={(event) => setComment(event.target.value)} />
          </label>
          <details className="break-words text-xs text-[#636877]">
            <summary className="cursor-pointer font-semibold">История отправления</summary>
            <p className="mt-2">Впервые обнаружено: {editor.draft.first_seen} · последняя сверка: {editor.draft.last_seen}</p>
            {(editor.draft.events || []).map((event, index) => <p key={index} className="mt-2">{stamp(event.at)} · {event.by} · {event.status} · {event.text}</p>)}
          </details>
          <button type="submit" disabled={saving} className={primary}>{saving ? "Сохранение…" : "Сохранить"}</button>
        </form> : <>
          {singleRun && run && <>
            <header className="flex flex-wrap items-start justify-between gap-2 px-3 pt-3 sm:px-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="break-words text-base font-bold">{run.marketplace} · {periodName(run.period)}</h3>
                  <span title={run.status}><StatusBadge status={oldRun(run) ? "Требует обновления" : run.status} /></span>
                </div>
                <p className={"mt-1 break-words " + muted}>{run.organization}{run.checked_through && <> · Данные на {displayDate(run.checked_through)}</>}</p>
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                <button type="button" className={button} aria-pressed={history} onClick={() => setHistory((value) => !value)}>
                  <History size={14} /> История
                </button>
                {(run.conditions || run.status !== "Закрыта") && <details key={selectedId} className="relative">
                  <summary className={button + " w-8 cursor-pointer list-none px-0 [&::-webkit-details-marker]:hidden"} aria-label="Действия по сверке"><Ellipsis size={15} /></summary>
                  <div className="absolute right-0 z-10 mt-1 grid w-48 gap-0.5 rounded-lg border border-[#CBCFD8] bg-white p-1 shadow-lg">
                    {run.conditions && <button type="button" className="rounded-md px-2 py-1.5 text-left text-xs hover:bg-[#F6F7F9]"
                      onClick={(event) => { event.currentTarget.closest("details").open = false; setConditions((value) => !value); }}>{conditions ? "Скрыть условия сверки" : "Условия сверки"}</button>}
                    {run.status !== "Закрыта" && <button type="button" disabled={loading || saving} className="rounded-md px-2 py-1.5 text-left text-xs hover:bg-[#F6F7F9] disabled:opacity-50"
                      onClick={(event) => { event.currentTarget.closest("details").open = false; setClosing(records[runKey(run)]); }}>Подтвердить закрытие</button>}
                  </div>
                </details>}
              </div>
            </header>
            {conditions && run.conditions && <p className="mx-3 mt-2 break-words rounded-lg bg-[#F3F5F7] px-2.5 py-2 text-xs text-[#636877] sm:mx-4">{run.conditions}</p>}
          </>}
          {singleRun && !run ? <p className="p-4 text-sm text-[#636877]">{loading ? "Загрузка сверок…" : error ? "Обновите список, чтобы повторить загрузку." : "Сверок пока нет."}</p>
            : singleRun && history ? <section aria-label="История сверки" className="space-y-2 px-3 py-3 text-sm sm:px-4">
              {(run.events || []).length === 0 && <p className={muted}>В истории пока нет записей.</p>}
              {(run.events || []).map((event, index) => <p key={index} className="break-words">{stamp(event.at)} · {event.by} · {event.kind} · {event.text}</p>)}
            </section> : <>
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
                <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                  Проблемные отправления
                  <span title="Открытые отправления" className="rounded-md bg-[#EDF0F4] px-1.5 py-0.5 text-xs font-semibold tabular-nums text-[#636877]">
                    {singleRun ? openCount : totalOpen}{singleRun && oldRun(run) && " · по старой сверке"}
                  </span>
                </h3>
                <button type="button" aria-label="Фильтры проблемных заказов" aria-expanded={filterOpen} title="Фильтры проблемных заказов"
                  onClick={() => setFilterOpen((value) => !value)} className={button + " w-8 px-0" + (filterOpen ? " !bg-[#EDF0F4]" : "")}><SlidersHorizontal size={15} /></button>
              </div>
              {filterOpen && <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 sm:px-4">
                <input type="search" aria-label="Поиск отправления" className={control + " flex-[1_1_10rem]"} placeholder="Отправление или причина" value={search} onChange={(event) => setSearch(event.target.value)} />
                <select aria-label="Статус проблемы" className={control} value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Все статусы</option>{problemStatuses.map((value) => <option key={value}>{value}</option>)}</select>
                {!singleRun && <select aria-label="Организация" className={control} value={organization} onChange={(event) => setOrganization(event.target.value)}><option value="">Все организации</option>{[...new Set(runs.map((item) => item.organization))].map((value) => <option key={value}>{value}</option>)}</select>}
                <select aria-label="Исполнитель" className={control} value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Все исполнители</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
                <button type="button" className={button} onClick={resetFilters}>Сбросить</button>
              </div>}
              <table aria-label="Проблемные отправления" className="w-full table-fixed text-left text-[13px] max-sm:block">
                <thead className="border-y border-[#E0E3EA] bg-[#F3F5F7] text-xs text-[#636877] max-sm:sr-only">
                  <tr>{[["Отправление", "w-[25%] pl-3 sm:pl-4"], ["Расхождения", "w-[39%]"], ["Статус", "w-[19%]"], ["Исполнитель", "w-[17%] pr-3 sm:pr-4"]].map(([label, sizing]) =>
                    <th scope="col" key={label} className={"break-words px-2 py-2 font-semibold " + sizing}>{label}</th>)}</tr>
                </thead>
                <tbody className="max-sm:block">
                  {visible.map((row) => {
                    const parent = runsById.get(row.reconciliation_id);
                    const context = singleRun ? row.scheme : [row.scheme, parent?.marketplace, parent?.period].filter(Boolean).join(" · ");
                    return <tr key={problemKey(row)} className="border-b border-[#E0E3EA] hover:bg-[#F6F7F9] max-sm:flex max-sm:flex-wrap max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-3 max-sm:py-2">
                      <td className="min-w-0 break-words sm:py-2 sm:pl-4 sm:pr-2">
                        <button type="button" disabled={loading} onClick={() => openProblem(row)} aria-label={"Открыть отправление " + row.posting_number}
                          className="inline-flex max-w-full items-center gap-0.5 text-left font-semibold tabular-nums text-[#2B5CB7] hover:underline disabled:opacity-50">
                          <span className="min-w-0 break-all sm:break-words">{row.posting_number}</span><ChevronRight size={13} className="shrink-0" />
                        </button>
                        {context && <div className={"mt-0.5 " + muted}>{context}</div>}
                      </td>
                      <td className="min-w-0 break-words max-sm:order-last max-sm:w-full sm:px-2 sm:py-2">
                        {(row.reasons || "").split(" • ").map((reason, index) => <p key={index} className={index ? "mt-0.5 text-[#636877]" : ""}>{reason}</p>)}
                      </td>
                      <td className="min-w-0 break-words sm:px-2 sm:py-2"><StatusBadge status={row.status} /></td>
                      <td className={"min-w-0 break-words max-sm:w-full sm:py-2 sm:pl-2 sm:pr-4 " + muted}>{name(row.assignee)}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
              {!visible.length && <p className="p-4 text-sm text-[#636877]">{loading ? "Загрузка отправлений…" : "По выбранным условиям отправлений нет."}</p>}
              {visible.length > 0 && <p className={"px-3 py-2 tabular-nums sm:px-4 " + muted} aria-live="polite">Показано {visible.length}</p>}
            </>}
        </>}
      </div>
    </div>
    {closing && <div className="fixed inset-0 z-[85] flex items-center justify-center bg-neutral-900/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Закрытие сверки" className="w-full max-w-md rounded-2xl bg-white p-5">
        <h3 className="text-lg font-bold">Закрываем сверку?</h3><p className="mt-2 text-sm">{closing.value.organization} · {closing.value.marketplace} · {periodName(closing.value.period)}</p>
        <p className="mt-2 text-sm">Открытых проблем: {openCounts.get(closing.value.id) || 0}. {closing.value.conditions}</p>
        <p className="mt-2 text-xs text-neutral-500">Подтверждение будет записано от {userEmail}. Проблемные отправления и их история сохранятся.</p>
        <textarea aria-label="Основание закрытия" placeholder="Основание закрытия и ограничения" className={control + " mt-3 w-full"} value={closureNote} onChange={(event) => setClosureNote(event.target.value)} />
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2"><button disabled={saving || !closureNote.trim()} className={primary} onClick={closeRun}>Подтверждаю закрытие</button><button disabled={saving} className={button} onClick={() => { setClosing(null); setClosureNote(""); }}>Отмена</button></div>
      </div>
    </div>}
  </section>;
}
