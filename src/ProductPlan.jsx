import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Rocket, Zap, Hourglass, Crown, Flame, Sparkles, Target, FlaskConical, TrendingUp, Gem, Heart, Snowflake, Eye, Repeat2, PackageCheck, Flag, X } from "lucide-react";

const icons = [
  ["rocket", Rocket, "Новинка"], ["zap", Zap, "Быстрый тест"], ["hourglass", Hourglass, "Долгий тест"], ["crown", Crown, "Топ продаж"],
  ["flame", Flame, "Горячий товар"], ["sparkles", Sparkles, "Новинка сезона"], ["target", Target, "Цель"], ["flask", FlaskConical, "Эксперимент"],
  ["growth", TrendingUp, "Рост"], ["gem", Gem, "Премиум"], ["heart", Heart, "Любимчик"], ["snow", Snowflake, "Пауза"],
  ["eye", Eye, "Наблюдение"], ["repeat", Repeat2, "Повторный заказ"], ["box", PackageCheck, "Пополнение"], ["flag", Flag, "Приоритет"],
];

export default function ProductPlan({ product, plan, onSave, actionClass }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef(null);
  const open = !!draft;
  useEffect(() => {
    if (!open) return;
    const node = dialog.current;
    node.showModal();
    const protect = e => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", protect);
    return () => { node.close(); window.removeEventListener("beforeunload", protect); };
  }, [open]);
  const Icon = icons.find(([id]) => id === (draft?.icon ?? plan?.icon))?.[1] || Rocket;
  const close = () => { if (!busy) setDraft(null); };
  const submit = async e => {
    e.preventDefault();
    if (busy || !onSave) return;
    setBusy(true);
    setError("");
    try {
      await onSave(product.id, draft.before, {icon:draft.icon, text:draft.text.trim()});
      setDraft(null);
    } catch (err) {
      setError(err.message || "Не удалось сохранить план. Повторите попытку.");
    } finally { setBusy(false); }
  };
  return <>
    <button type="button" aria-label="План по товару" title={plan?.text || "План по товару"} aria-haspopup="dialog"
      className={actionClass + (open || plan?.text ? " bg-[#DFF5EE] text-[#00775F] hover:bg-[#ccefe5]" : " bg-[#EDF0F4] text-[#636877] hover:bg-[#E0E3EA]")}
      onClick={() => { setError(""); setDraft({before:plan, icon:plan?.icon || "rocket", text:plan?.text || ""}); }}>
      <Icon size={14}/>
    </button>
    {open && createPortal(<dialog ref={dialog} aria-label="План по товару" aria-modal="true"
      onCancel={e=>{e.preventDefault();close();}}
      className="fixed inset-0 m-auto w-[420px] max-w-[94vw] rounded-2xl border border-[#dfe3ec] bg-white p-4 text-[#1e2024] shadow-xl backdrop:bg-black/20">
      <form onSubmit={submit}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">План по товару</h2>
          <button type="button" aria-label="Закрыть" disabled={busy} onClick={close} className="p-1 text-[#626879]"><X size={18}/></button>
        </div>
        <div className="truncate text-sm text-[#626879]">{[product.code,product.name].filter(Boolean).join(" · ")}</div>
        <div role="group" aria-label="Иконка в РНП" className="my-3 grid grid-cols-8 gap-1.5">
          {icons.map(([id,Glyph,label]) => <button key={id} type="button" aria-label={label} aria-pressed={draft.icon===id}
            disabled={busy || !onSave} onClick={()=>setDraft({...draft,icon:id})}
            className={"flex aspect-square items-center justify-center rounded-lg " + (draft.icon===id ? "bg-[#1e2024] text-white" : "bg-[#f4f5f7] text-[#626879] hover:bg-[#e6ebf1]")}>
            <Glyph size={20}/>
          </button>)}
        </div>
        <textarea aria-label="План" placeholder="Что делаем с товаром и зачем?" rows={5} maxLength={1500} readOnly={busy || !onSave}
          className="block w-full resize-y rounded-xl border border-[#d7dce5] p-3 text-sm focus:border-emerald-600"
          value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2 text-sm font-semibold">
          <button type="button" disabled={busy} onClick={close} className="rounded-lg border px-3 py-2">Отмена</button>
          <button disabled={busy || !onSave} className="rounded-lg bg-[#1e2024] px-3 py-2 text-white disabled:opacity-50">{busy?"Сохраняем…":"Сохранить"}</button>
        </div>
      </form>
    </dialog>,document.body)}
  </>;
}
