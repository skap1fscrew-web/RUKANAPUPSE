import { useId, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, NotebookPen, Pencil } from "lucide-react";

function GrowingText({ value, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const field = ref.current;
    let width;
    const fit = () => {
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(field);
    return () => observer.disconnect();
  }, [value]);
  return <textarea {...props} value={value} ref={ref} />;
}

function Regulation({ text, onChange }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const hasText = !!text.trim();
  return (
    <div className={open ? "rounded-xl bg-[#EAF2FE]" : ""}>
      <button type="button" aria-expanded={open} aria-controls={panelId}
        onClick={() => { setOpen(!open); setEditing(!open && !hasText); }}
        className={"inline-flex min-h-[34px] items-center gap-2 rounded-[10px] bg-[#EAF2FE] px-3 text-[13px] font-semibold text-[#285FB6] hover:bg-[#DFECFF] " + (open ? "w-full pt-1" : "")}>
        <BookOpen size={16} aria-hidden="true" />Регламент
        <ChevronDown size={15} aria-hidden="true" className={open ? "ml-auto rotate-180" : ""} />
      </button>
      <div id={panelId} hidden={!open} className="px-3.5 pb-2 pt-1">
        {open && (editing ? (
          <GrowingText aria-label="Текст регламента" autoFocus rows={3}
            value={text} onChange={(e) => onChange(e.target.value)}
            placeholder="Что сделать и какой нужен результат"
            className="block w-full resize-none overflow-hidden rounded-lg bg-white p-2.5 text-sm font-normal leading-relaxed focus:ring-2 focus:ring-blue-200" />
        ) : (
          <p className="whitespace-pre-wrap text-sm font-normal leading-relaxed [overflow-wrap:anywhere]">{text}</p>
        ))}
        <button type="button" onClick={() => setEditing(!editing)}
          className="-ml-1.5 mt-1 flex min-h-8 items-center gap-1.5 rounded-lg px-1.5 text-xs font-semibold text-[#285FB6] hover:bg-white/70">
          {editing ? <Check size={14} aria-hidden="true" /> : <Pencil size={13} aria-hidden="true" />}
          {editing ? "Готово" : hasText ? "Изменить" : "Добавить регламент"}
        </button>
      </div>
    </div>
  );
}

export default function OperationFields({ job, onChange }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GrowingText aria-label="Название операционной задачи" value={job.title} rows={1}
        onChange={(e) => onChange("title", e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        placeholder="Название операционной задачи…" autoFocus={!!job._new}
        className="job-editor-title w-full shrink-0 resize-none overflow-hidden break-words rounded-md bg-transparent px-0.5 text-[22px] font-semibold leading-snug tracking-[-0.035em] placeholder:text-neutral-300" />
      <Regulation text={job.regulation ?? ""} onChange={(value) => onChange("regulation", value)} />
      <label className="flex flex-1 flex-col gap-2">
        <span className="flex items-center gap-2 text-[13px] font-semibold">
          <NotebookPen size={16} aria-hidden="true" className="text-[#636877]" />Заметка
        </span>
        <textarea aria-label="Заметка операционной задачи" value={job.note || ""}
          onChange={(e) => onChange("note", e.target.value)} placeholder="Добавить заметку" rows={5}
          className="job-editor-note w-full flex-1 resize-y rounded-xl border border-[#E0E3EA] px-3.5 py-2.5 text-sm font-normal leading-relaxed text-[#1E2023] placeholder:text-neutral-400 focus:border-[#A4A9B5] focus:outline-none focus:ring-2 focus:ring-[#EDF0F4]" />
      </label>
    </div>
  );
}
