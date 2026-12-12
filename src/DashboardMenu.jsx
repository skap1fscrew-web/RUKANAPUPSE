import React, {useEffect, useRef, useState} from "react";
import {Settings2, SlidersHorizontal, X} from "lucide-react";

export default function DashboardMenu({options, isVisible, onToggle, hint, toolbar = false}) {
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const trigger = useRef(null);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!menu.current?.contains(event.target)) setOpen(false); };
    const escape = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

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
          <span className="ml-1 text-xs text-[#959DAD]">{options.filter(([id]) => isVisible(id)).length}</span>
        </h3>
        <button type="button" onClick={close} aria-label="Закрыть настройки дашбордов"
          className="flex h-6 w-6 items-center justify-center rounded-md text-[#959DAD] hover:bg-[#EDF0F4] hover:text-[#636877]">
          <X size={14} />
        </button>
      </div>
      <div className="mb-2 text-[11px] text-[#959DAD]">{hint}</div>
      {options.map(([id,label]) => {
        const visible = isVisible(id);
        return <button key={id} type="button" role="switch" aria-checked={visible} onClick={() => onToggle(id)}
          className="flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-1 text-left text-sm font-semibold hover:bg-[#F6F7F9]">
          <span>{label}</span>
          <span aria-hidden="true" className={"relative h-[18px] w-8 shrink-0 rounded-full " + (visible ? "bg-[#1E2023]" : "bg-[#CBCFD8]")}>
            <span className={"absolute top-0.5 h-[14px] w-[14px] rounded-full bg-white transition-all " + (visible ? "left-[16px]" : "left-0.5")} />
          </span>
        </button>;
      })}
    </div>}
  </div>;
}
