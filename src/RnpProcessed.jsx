import { useState } from "react";

export const processedPrefix = "rnpProcessed:";
export const processedKey = (market, product, day) => processedPrefix + [market, product, day].join(":");
const format = new Intl.DateTimeFormat("ru-RU", {timeZone:"Europe/Moscow", dateStyle:"short", timeStyle:"short"});

export function RnpProcessed({value, day, onSave}) {
  const [pending,setPending] = useState(null);
  const checked = pending ?? Boolean(value);
  const hint = pending !== null ? "Сохранение…" : value || "Отметить как обработанное";
  async function toggle(event) {
    const next = event.target.checked;
    setPending(next);
    try {
      await onSave(next ? format.format(new Date()) + " МСК" : "");
    } catch {
      window.alert("Не удалось сохранить отметку. Повторите попытку.");
    } finally {
      setPending(null);
    }
  }
  return <label title={hint} style={{display:"grid",placeItems:"center",height:"100%",minHeight:27,
    background:checked?"#E4F8EF":undefined,cursor:onSave?"pointer":"default"}}>
    <input type="checkbox" aria-label={`Обработано за ${day}. ${hint}`} checked={checked}
      disabled={!onSave || pending !== null} onChange={toggle}
      style={{width:16,height:16,margin:0,accentColor:"#00865f",cursor:"inherit"}} />
  </label>;
}
