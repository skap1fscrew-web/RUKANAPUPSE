import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export const RNP_COMMENT_PREFIX = "rnpComment:";
export const rnpCommentKey = (marketplace, productId, day) => `${RNP_COMMENT_PREFIX}${marketplace}:${productId}:${day}`;

const dateLabel = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });
const displayDay = day => dateLabel.format(new Date(day + "T12:00:00Z"));

export function RnpCommentCell({ text, day, editable, expanded, popupId, onOpen }) {
  const firstLine = text.split("\n", 1)[0].trim();
  return <button type="button" disabled={!editable && !text} aria-haspopup="dialog" aria-expanded={expanded}
    aria-controls={expanded ? popupId : undefined}
    aria-label={`Комментарий за ${displayDay(day)}${text ? ", " + text : ""}`}
    title={text || (editable ? "Добавить комментарий" : undefined)}
    className={"block min-h-[26px] w-full truncate px-1.5 text-xs hover:bg-[#F6F7F9] aria-expanded:bg-[#EDF0F4] disabled:hover:bg-transparent " +
      (text ? "text-left text-[#1E2023]" : "text-center text-[#636877]")}
    onClick={event => onOpen(event.currentTarget)}>
    {firstLine || (editable ? "+" : "")}
  </button>;
}

export function RnpCommentEditor({ id, anchor, day, text, onSave, onClose }) {
  const panel = useRef(null);
  const field = useRef(null);
  const pending = useRef(false);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const value = (draft ?? text).trim();

  useLayoutEffect(() => {
    const node = panel.current;
    const place = () => {
      const zoom = node.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const rect = anchor.getBoundingClientRect();
      const width = window.innerWidth / zoom;
      const height = window.innerHeight / zoom;
      const popupWidth = Math.min(300, width - 16);
      node.style.width = popupWidth + "px";
      node.style.maxHeight = height - 16 + "px";
      const popupHeight = node.getBoundingClientRect().height / zoom;
      const below = rect.bottom / zoom + 6;
      const top = below + popupHeight <= height - 8 ? below : rect.top / zoom - popupHeight - 6;
      node.style.left = Math.max(8, Math.min(rect.left / zoom, width - popupWidth - 8)) + "px";
      node.style.top = Math.max(8, Math.min(top, height - popupHeight - 8)) + "px";
    };
    place();
    field.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  const close = () => {
    onClose(anchor);
    anchor.focus({ preventScroll: true });
  };
  useEffect(() => {
    const outside = event => {
      if (!pending.current && value === text && !panel.current?.contains(event.target) && !anchor.contains(event.target)) onClose(anchor);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose, value, text]);

  const save = async event => {
    event.preventDefault();
    if (!onSave || pending.current || value === text) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(value);
      if (panel.current) close();
    } catch (error) {
      console.error("[РНП] не удалось сохранить комментарий", error);
      setError("Не удалось сохранить комментарий. Попробуйте ещё раз.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return createPortal(
    <form ref={panel} id={id} role="dialog" aria-labelledby={id + "-title"} onSubmit={save}
      className="fixed z-[115] space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-[#CBCFD8] bg-white p-3 text-[#1E2023] shadow-lg"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!pending.current) close();
      }}>
      <label id={id + "-title"} htmlFor={id + "-field"} className="block text-sm font-semibold">Комментарий · {displayDay(day)}</label>
      <textarea id={id + "-field"} ref={field} rows={3} value={draft ?? text} readOnly={!onSave || saving}
        onChange={event => setDraft(event.target.value)} placeholder="Напиши комментарий…"
        className="block w-full resize-y rounded-md border border-[#CBCFD8] px-2 py-1.5 text-sm focus:border-[#636877] focus:outline-none" />
      {error && <p role="alert" className="text-xs text-[#AD4C42]">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={close} disabled={saving}
          className="rounded-md bg-[#EDF0F4] px-2.5 py-1.5 text-xs font-medium text-[#1E2023] hover:bg-[#E0E3EA] disabled:opacity-50">{onSave ? "Отмена" : "Закрыть"}</button>
        {onSave && <button type="submit" disabled={saving || value === text}
          className="rounded-md bg-[#1E2023] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#383B42] disabled:opacity-50">{saving ? "Сохраняю…" : "Сохранить"}</button>}
      </div>
    </form>,
    document.body,
  );
}
