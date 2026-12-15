import React, {useEffect, useRef, useState} from "react";
import {GripVertical, Settings2, SlidersHorizontal, X} from "lucide-react";
import {moveDashboard} from "./lib/dashboardOrder";

export default function DashboardMenu({options, fixedOptions = [], groupStart, groupLabel, onReorder, isVisible, onToggle, hint, toolbar = false}) {
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);
  const drag = useRef(null);
  const [moving, setMoving] = useState(null);

  function startDrag(event, index) {
    if (drag.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const node = list.current;
    const centers = Array.from(node.querySelectorAll("[data-sort-row]"), row => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    const ids = options.map(([id]) => id);
    drag.current = {ids, next:ids, centers, from:index, to:index, pointer:event.pointerId,
      offset:event.clientY - centers[index], scroll:node.parentElement.scrollTop, onReorder};
    node.setPointerCapture(event.pointerId);
    setMoving(ids[index]);
  }

  function moveDrag(event) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    const panel = list.current.parentElement;
    const rect = panel.getBoundingClientRect();
    if (event.clientY < rect.top + 20) panel.scrollTop -= 12;
    else if (event.clientY > rect.bottom - 20) panel.scrollTop += 12;
    const y = event.clientY - d.offset + panel.scrollTop - d.scroll;
    const to = d.centers.reduce((best, center, i) =>
      Math.abs(center - y) < Math.abs(d.centers[best] - y) ? i : best, 0);
    if (to === d.to) return;
    d.to = to;
    d.next = moveDashboard(d.ids, d.from, to, groupStart);
    d.onReorder(d.next, false);
  }

  function finishDrag(commit) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setMoving(null);
    d.onReorder(commit ? d.next : d.ids, commit && d.from !== d.to);
  }

  function moveKey(event, index) {
    if (drag.current || !["ArrowUp","ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const ids = options.map(([id]) => id);
    const next = moveDashboard(ids, index, index + (event.key === "ArrowUp" ? -1 : 1), groupStart);
    if (next === ids) return;
    const handle = event.currentTarget;
    onReorder(next, true);
    requestAnimationFrame(() => handle.focus({preventScroll:false}));
  }

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const outside = event => {
      if (!menu.current?.contains(event.target)) {
        finishDrag(false);
        setOpen(false);
      }
    };
    const escape = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (drag.current) finishDrag(false);
        else close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  function toggle([id,label]) {
    const visible = isVisible(id);
    return <button key={id} type="button" role="switch" aria-checked={visible} onClick={() => onToggle(id)}
      className="flex min-h-9 min-w-0 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-sm font-semibold hover:bg-[#F6F7F9]">
      <span>{label}</span>
      <span aria-hidden="true" className={"relative h-[18px] w-8 shrink-0 rounded-full " + (visible ? "bg-[#1E2023]" : "bg-[#CBCFD8]")}>
        <span className={"absolute top-0.5 h-[14px] w-[14px] rounded-full bg-white transition-all " + (visible ? "left-[16px]" : "left-0.5")} />
      </span>
    </button>;
  }

  return <div ref={menu} className={toolbar ? "relative ml-auto flex shrink-0 items-center" : "relative shrink-0 self-start"}>
    <button ref={trigger} type="button" onClick={() => setOpen(value => !value)}
      aria-label="Настроить дашборды" title="Настроить дашборды" aria-expanded={open} aria-haspopup="dialog"
      className={toolbar ? "task-action-icon rounded-[9px] aria-expanded:bg-[#1E2023]" :
        "flex h-9 w-9 items-center justify-center rounded-lg transition " +
        (open ? "bg-[#1E2023] text-white" : "bg-[#EDF0F4] text-[#636877] hover:bg-[#E0E3EA]")}>
      {toolbar ? <Settings2 size={16} aria-hidden="true" className={open ? "text-white" : undefined} /> : <SlidersHorizontal size={16} />}
    </button>
    {open && <div role="dialog" aria-label="Отображение дашбордов"
      className="absolute right-0 top-full z-[80] mt-2 max-h-[70vh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-[#CBCFD8] bg-white p-3.5 text-[#636877] shadow-xl">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[#1E2023]">Дашборды
          <span className="ml-1 text-xs text-[#959DAD]">{[...options,...fixedOptions].filter(([id]) => isVisible(id)).length}</span>
        </h3>
        <button type="button" onClick={close} aria-label="Закрыть настройки дашбордов"
          className="flex h-6 w-6 items-center justify-center rounded-md text-[#959DAD] hover:bg-[#EDF0F4] hover:text-[#636877]">
          <X size={14} />
        </button>
      </div>
      <div className="mb-2 text-[11px] text-[#959DAD]">{hint}</div>
      {onReorder ? <div ref={list} onPointerMove={moveDrag}
        onPointerUp={event => { if (drag.current?.pointer === event.pointerId) finishDrag(true); }}
        onLostPointerCapture={event => { if (drag.current?.pointer === event.pointerId) finishDrag(false); }}>
        {options.map((option,index) => <React.Fragment key={option[0]}>
          {index===groupStart&&<h4 className="mt-1 border-t border-[#DFE3EB] px-1 pt-2 text-xs font-semibold">{groupLabel}</h4>}
          <div data-sort-row=""
            className={"flex items-center rounded-lg " + (moving === option[0] ?
              "bg-[#EAF2FF] text-[#2B62BA] shadow-sm" : "hover:bg-[#F6F7F9]")}>
            <button type="button" aria-label={`Переместить ${option[1]}, позиция ${index+1} из ${options.length}`}
              aria-keyshortcuts="ArrowUp ArrowDown" title="Перетащите или используйте стрелки ↑ ↓"
              className="flex h-9 w-7 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-[#8993A7] hover:text-[#2B62BA] active:cursor-grabbing [@media(pointer:coarse)]:size-11"
              onPointerDown={event => startDrag(event,index)} onKeyDown={event => moveKey(event,index)}>
              <GripVertical size={16} aria-hidden="true"/>
            </button>
            {toggle(option)}
          </div>
        </React.Fragment>)}
      </div> : options.map(toggle)}
      {fixedOptions.length>0 && <div className="mt-1 border-t border-[#DFE3EB] pt-1">{fixedOptions.map(toggle)}</div>}
    </div>}
  </div>;
}
