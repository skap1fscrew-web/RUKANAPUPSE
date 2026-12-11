import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { uid } from "./lib/jobState";

const mainFields = {
  bloggers: ["who", "format", "integ"],
  vykupy: ["who", "cost", "goods", "money"],
  razdachi: ["who", "cashback", "cost"],
};
const subtitles = {
  bloggers: entry => entry.format,
  vykupy: entry => [entry.goods && "Товар у нас", entry.money && "Оплачено"].filter(Boolean).join(" · "),
  razdachi: entry => entry.cashback ? `Кешбэк ${entry.cashback}%` : "",
};
const dateLabel = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });
const displayDay = day => dateLabel.format(new Date(day + "T12:00:00Z"));
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 0 });
const plural = new Intl.PluralRules("ru-RU");
const entryCount = n => n + " " + ({ one: "запись", few: "записи", many: "записей" }[plural.select(n)] || "записи");
const inputClass = "ap-field min-h-8 w-full min-w-0 rounded-lg border border-[#CBCFD8] bg-white px-2 py-1.5 text-xs text-[#1E2023] placeholder:text-[#767E8F] focus:border-[#765199] focus:outline-none";
const quietButton = "ap-action rounded-lg px-2 py-1.5 text-xs font-medium text-[#636877] hover:bg-[#EDF0F4] disabled:opacity-50";
const primaryButton = "ap-action ap-main inline-flex items-center gap-1 rounded-lg bg-[#1E2023] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#383B42] disabled:opacity-50";

export const isRnpDayEntry = taskId => Object.hasOwn(mainFields, taskId);

export function RnpDayEntryCell({ task, day, summary, expanded, popupId, onOpen }) {
  const info = summary ? entryCount(summary.count) + " · " + money.format(summary.cost) : "Добавить запись";
  const text = `${task.label} · ${displayDay(day)} · ${info}`;
  return <button type="button" aria-label={text} title={text} aria-haspopup="dialog"
    aria-expanded={expanded} aria-controls={expanded ? popupId : undefined}
    onClick={event => onOpen(event.currentTarget)}
    className={summary
      ? "flex min-h-[26px] w-full items-center justify-center gap-1 truncate px-0.5 text-[#603780] tabular-nums hover:bg-[#F4EDF8]" +
        (expanded ? " bg-[#EEE5F6] shadow-[inset_0_-2px_#765199]" : "")
      : "rnp-cell-button text-center text-[#636877]"}>
    {summary ? <><span>{summary.count}</span>{summary.cost !== 0 &&
      <span className="truncate text-[10px] font-medium">{money.format(summary.cost)}</span>}</> : "+"}
  </button>;
}

function EntryField({ field, draft, change, taskId, listId, bloggerDB }) {
  const { id, type, toggleId, valueId, amountId, options } = field;
  const label = taskId === "bloggers" && id === "who" ? "Блогер" : id === "money" ? "Деньги переведены" : field.label;
  const value = draft[id] ?? "";
  const full = id === "who" || id === "link" || id === "note" || type === "condCost" || type === "condChoice";
  const check = (key, text) => <label className="flex items-center gap-1.5 text-xs text-[#1E2023]">
    <input type="checkbox" checked={!!draft[key]} onChange={event => change(key, event.target.checked)} className="ap-check accent-[#765199]" />
    {text}
  </label>;
  const caption = "grid min-w-0 gap-1 text-[11px] font-medium text-[#636877]";
  const select = (key, values) => <select className={inputClass} value={draft[key] ?? ""} onChange={event => change(key, event.target.value)}>
    {!values.includes(draft[key]) && draft[key] ? <option value={draft[key]}>{draft[key]}</option> : null}
    <option value="">Выбрать</option>
    {values.map(option => <option key={option} value={option}>{option}</option>)}
  </select>;
  if (type === "bool") return check(id, label);
  if (type === "condCost" || type === "condChoice") {
    return <div className="col-span-2 grid gap-1.5">
      {check(toggleId, label)}
      {draft[toggleId] && (type === "condCost" ?
        <label className={caption}>{field.amountLabel}
          <input className={inputClass} value={draft[amountId] ?? ""} inputMode="decimal" placeholder="0"
            onChange={event => change(amountId, event.target.value)} />
        </label> :
        <label className={caption}>Статус отзыва{select(valueId, options)}</label>)}
    </div>;
  }
  const props = { className: inputClass, value, onChange: event => change(id, event.target.value) };
  return <label className={caption + (full ? " col-span-2" : "")}>
    {label}
    {type === "choice" || type === "triple" ? select(id, options) : id === "note" ?
      <textarea {...props} rows={2} className={inputClass + " resize-y"} /> :
      <input {...props} name={id} autoComplete="off" list={type === "ref" && bloggerDB.length ? listId : undefined}
        inputMode={type === "cost" || id === "cashback" ? "decimal" : type === "link" ? "url" : undefined}
        placeholder={id === "who" ? "Имя или ник" : type === "cost" ? "0" : type === "link" ? "https://…" : undefined} />}
  </label>;
}

export function RnpDayEntries({ id, anchor, task, day, entries, bloggerDB, recordCost, onSave, onClose }) {
  const popup = useRef(null);
  const surface = useRef(null);
  const content = useRef(null);
  const closeButton = useRef(null);
  const busy = useRef(false);
  const [draft, setDraft] = useState(() => entries.length || !onSave ? null : { id: uid(), done: false });
  const [original, setOriginal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const listId = id + "-bloggers";
  const order = mainFields[task.id];
  const byId = new Map(task.fields.map(field => [field.id, field]));
  const extras = task.fields.filter(field => !order.includes(field.id));

  useLayoutEffect(() => {
    const node = popup.current;
    const scroll = surface.current;
    const place = () => {
      if (!anchor.isConnected) { if (!busy.current) onClose(anchor); return; }
      const zoom = node.currentCSSZoom || parseFloat(document.documentElement.style.zoom) || 1;
      const bounds = { width: window.innerWidth / zoom, height: window.innerHeight / zoom };
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(386, bounds.width - 16);
      node.style.width = width + "px";
      const center = (rect.left + rect.width / 2) / zoom;
      const left = Math.max(8, Math.min(center - width + 40, bounds.width - width - 8));
      const below = rect.bottom / zoom + 8;
      const above = rect.top / zoom - 8;
      const belowSpace = bounds.height - below - 8;
      const aboveSpace = above - 8;
      const natural = content.current.offsetHeight + 2;
      const showAbove = natural > belowSpace && aboveSpace > belowSpace;
      const height = Math.max(1, Math.min(natural, showAbove ? aboveSpace : belowSpace));
      const top = showAbove ? above - height : below;
      node.style.left = left + "px";
      node.style.top = Math.max(8, Math.min(top, bounds.height - height - 8)) + "px";
      node.style.setProperty("--rnp-popup-arrow-left", Math.max(12, Math.min(center - left - 4, width - 22)) + "px");
      node.dataset.side = showAbove ? "above" : "below";
      scroll.style.maxHeight = height + "px";
    };
    const onScroll = event => {
      if (!(event.target instanceof Node && node.contains(event.target))) place();
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(content.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, onClose]);

  useLayoutEffect(() => {
    const target = draft ? content.current.querySelector('input[name="who"]') : closeButton.current;
    target?.focus({ preventScroll: true });
  }, [draft?.id]);

  useEffect(() => {
    const outside = event => {
      if (!busy.current && !popup.current.contains(event.target) && !anchor.contains(event.target)) onClose(anchor);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose]);

  const showForm = entry => {
    setOriginal(entry ?? null);
    setDraft(entry ?? { id: uid(), done: false });
    setError("");
    setConfirmDelete(false);
  };
  const showList = () => {
    setDraft(null);
    setOriginal(null);
    setConfirmDelete(false);
    setError("");
    closeButton.current?.focus({ preventScroll: true });
  };
  const close = () => {
    onClose(anchor);
    anchor.focus({ preventScroll: true });
  };
  const change = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  const persist = async update => {
    if (busy.current || !onSave) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(update);
      showList();
    } catch (problem) {
      setError(problem.message || "Не удалось сохранить запись. Попробуйте ещё раз.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const submit = event => {
    event.preventDefault();
    const who = String(draft.who ?? "").trim();
    if (!original && !who) {
      setError("Укажи имя или ник.");
      content.current.querySelector('input[name="who"]')?.focus({ preventScroll: true });
      return;
    }
    const record = { ...draft, who };
    void persist(rows => {
      if (!original) return rows.some(row => row.id === record.id) ? rows : [...rows, record];
      if (!rows.some(row => row.id === original.id)) throw new Error("Запись удалили. Добавь её заново.");
      const changes = Object.fromEntries(Object.entries(record).filter(([key, value]) => value !== original[key]));
      return Object.keys(changes).length ? rows.map(row => row.id === original.id ? { ...row, ...changes } : row) : rows;
    });
  };
  const remove = () => void persist(rows => rows.some(row => row.id === original.id) ?
    rows.filter(row => row.id !== original.id) : rows);
  const renderField = field => <EntryField key={field.id} field={field} draft={draft} change={change}
    taskId={task.id} listId={listId} bloggerDB={bloggerDB} />;

  return createPortal(
    <section ref={popup} id={id} role="dialog" aria-labelledby={id + "-title"}
      className="rnp-day-entry-popover fixed z-[115] text-[#1E2023]"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy.current) close();
      }}>
      <div ref={surface} className="ap-modal overscroll-contain overflow-y-auto rounded-xl border border-[#CBCFD8] bg-white shadow-lg">
        <div ref={content}>
          <header className="ap-header flex items-start justify-between gap-2 border-b border-[#E0E3EA] px-3 py-2.5">
            <div>
              <h3 id={id + "-title"} className="text-sm font-semibold">{task.label}</h3>
              <p className="text-xs text-[#636877]">{displayDay(day)}</p>
            </div>
            <div className="flex items-center gap-1">
              {draft && entries.length > 0 && <button type="button" className={quietButton} onClick={showList} disabled={saving}>{entryCount(entries.length)}</button>}
              <button type="button" className={quietButton} ref={closeButton} aria-label="Закрыть окно" onClick={close} disabled={saving}><X size={15} /></button>
            </div>
          </header>
          {draft ? <form onSubmit={submit} className="px-3 py-2.5">
            <fieldset disabled={saving} className="min-w-0">
              <div className="grid grid-cols-2 gap-2">
                {order.map(key => renderField(byId.get(key)))}
              </div>
              {task.id === "bloggers" && bloggerDB.length > 0 && <datalist id={listId}>
                {bloggerDB.map(row => <option key={row.id} value={row.name} label={row.status || undefined} />)}
              </datalist>}
              <details key={draft.id} className="mt-2">
                <summary className="w-fit cursor-pointer py-1 text-xs text-[#636877]">Дополнительные поля</summary>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {extras.map(renderField)}
                  <label className="col-span-2 flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={!!draft.done} onChange={event => change("done", event.target.checked)} className="ap-check accent-[#765199]" />
                    Выполнено
                  </label>
                </div>
              </details>
            </fieldset>
            {error && <p role="alert" className="mt-2 text-xs text-[#AD4C42]">{error}</p>}
            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1">
              {original && <button type="button" className={quietButton + " mr-auto " + (confirmDelete ? "text-[#AD4C42]" : "")}
                aria-label={confirmDelete ? "Подтвердить удаление" : "Удалить запись"} disabled={saving}
                onClick={confirmDelete ? remove : () => setConfirmDelete(true)}>{confirmDelete ? "Удалить запись?" : <Trash2 size={14} />}</button>}
              <button type="button" className={quietButton} disabled={saving} onClick={() => entries.length ? showList() : close()}>Отмена</button>
              <button type="submit" className={primaryButton} disabled={saving}>{saving ? "Сохраняю…" : "Сохранить"}</button>
            </div>
          </form> : <div className="px-3 py-2.5">
            <p className="pb-1 text-xs text-[#636877]" aria-live="polite">
              {entries.length ? entryCount(entries.length) + " · " + money.format(entries.reduce((sum, entry) => sum + recordCost(task.fields, entry), 0)) : "Записей пока нет"}
            </p>
            <ul>
              {entries.map(entry => {
                const name = entry.who || "Без имени";
                const detail = subtitles[task.id](entry);
                return <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-[#E0E3EA] py-1.5 text-xs">
                  <div className="min-w-0 break-words">
                    <span className="inline-flex max-w-full items-center gap-1">
                      {entry.done && <Check size={12} className="shrink-0 text-[#087A5A]" role="img" aria-label="Выполнено" />}
                      <span className="min-w-0 break-words">{name}</span>
                    </span>
                    {detail && <span className="block text-[11px] text-[#636877]">{detail}</span>}
                  </div>
                  <span className="font-semibold tabular-nums">{money.format(recordCost(task.fields, entry))}</span>
                  {onSave && <button type="button" className={quietButton} aria-label={"Редактировать: " + name} onClick={() => showForm(entry)}><Pencil size={13} /></button>}
                </li>;
              })}
            </ul>
            {onSave && <div className="mt-2.5 flex justify-end">
              <button type="button" className={primaryButton} onClick={() => showForm()}><Plus size={13} />Добавить</button>
            </div>}
          </div>}
        </div>
      </div>
    </section>,
    document.body,
  );
}
