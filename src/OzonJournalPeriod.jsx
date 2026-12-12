import React, {useEffect,useRef,useState} from "react";
import {CalendarDays,ChevronDown,ChevronLeft,ChevronRight} from "lucide-react";

const dayMs=86400000;
export const shiftDay=(day,count)=>new Date(Date.parse(day)+count*dayMs).toISOString().slice(0,10);
const short=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",timeZone:"UTC"});
const long=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
const monthFormat=new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric",timeZone:"UTC"});
const dayNumber=new Intl.DateTimeFormat("ru-RU",{day:"numeric",timeZone:"UTC"});
const weekdays=["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
const presets=[["1","Вчера"],["7","7 дней"],["14","14 дней"],["month","Этот месяц"]];
const focus="rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]";

function monthAt(month,offset) {
  const date=new Date(month+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+offset);
  return date.toISOString().slice(0,7);
}

function displayRange({from,to},today) {
  const formatter=from.slice(0,4)===today.slice(0,4)&&to.slice(0,4)===today.slice(0,4)?short:long;
  return from===to?formatter.format(new Date(to)):formatter.formatRange(new Date(from),new Date(to));
}

function presetPeriod(id,today,first) {
  const yesterday=shiftDay(today,-1);
  const to=id==="month"&&yesterday.slice(0,7)!==today.slice(0,7)?today:yesterday;
  const start=id==="month"?today.slice(0,7)+"-01":shiftDay(to,1-Number(id));
  return {from:first&&start<first?first:start,to};
}

export default function OzonJournalPeriod({period,today,first,latest,onChange}) {
  const [open,setOpen]=useState(false);
  const [month,setMonth]=useState(period.to.slice(0,7));
  const [anchor,setAnchor]=useState(null);
  const [error,setError]=useState("");
  const shell=useRef(null);
  const trigger=useRef(null);

  useEffect(()=>{
    if(!open)return;
    const dismiss=event=>{if(!shell.current?.contains(event.target))setOpen(false);};
    document.addEventListener("pointerdown",dismiss);
    return ()=>document.removeEventListener("pointerdown",dismiss);
  },[open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function toggle() {
    if(open){close();return;}
    setMonth(period.to.slice(0,7));
    setAnchor(null);
    setError("");
    setOpen(true);
  }

  function commit(value) {
    close();
    if(value.from!==period.from||value.to!==period.to)onChange(value);
  }

  function selectDay(day) {
    if(!anchor) {
      setAnchor(day);
      setError("");
      return;
    }
    const [from,to]=[anchor,day].sort();
    if(Date.parse(to)-Date.parse(from)>=31*dayMs) {
      setError("Выберите до 31 дня включительно");
      return;
    }
    commit({from,to});
  }

  const start=month+"-01";
  const end=monthAt(month,1)+"-01";
  const spaces=(new Date(start).getUTCDay()+6)%7;
  const days=Math.round((Date.parse(end)-Date.parse(start))/dayMs);
  const lower=first?.slice(0,7);
  const label=displayRange(period,today);

  return <div ref={shell} className="min-w-0 max-w-full lg:relative" onKeyDown={event=>{
    if(event.key==="Escape"&&open){event.stopPropagation();close();}
  }}>
    <button ref={trigger} type="button" onClick={toggle} aria-expanded={open} aria-label={"Выбрать период, "+label}
      className="flex h-8 max-w-full items-center gap-[7px] rounded-[10px] bg-[#F5F6F8] px-[11px] text-[12.5px] font-semibold tabular-nums text-[#626879] hover:bg-[#E9ECF1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]">
      <CalendarDays size={15} className="shrink-0 text-[#626879]" aria-hidden="true"/>
      <span className="truncate" title={label}>{label}</span><ChevronDown size={14} className="shrink-0 text-[#626879]" aria-hidden="true"/>
    </button>
    {open&&<section aria-label="Календарь" className="absolute left-3 top-full z-20 mt-1.5 w-[288px] max-w-[calc(100vw-42px)] rounded-xl border border-[#D9DDE6] bg-white p-2.5 shadow-lg sm:w-[304px] lg:left-0">
      <div role="group" aria-label="Быстрые периоды" className="flex flex-wrap gap-0.5 border-b border-[#E1E4EA] pb-1.5">
        {presets.map(([id,text])=>{
          const value=presetPeriod(id,today,first);
          return <button key={id} type="button" onClick={()=>commit(value)} disabled={value.from>value.to}
            className={`${focus} px-1.5 py-1.5 text-xs text-[#275D9C] hover:bg-[#EAF2FE] disabled:opacity-40`}>{text}</button>;
        })}
      </div>
      <div className="my-1 flex items-center justify-between gap-2">
        <button type="button" aria-label="Предыдущий месяц" disabled={!!lower&&month<=lower} onClick={()=>setMonth(value=>monthAt(value,-1))}
          className={`${focus} grid h-8 w-8 place-items-center hover:bg-[#EDF0F4] disabled:opacity-40`}><ChevronLeft size={17} aria-hidden="true"/></button>
        <strong className="text-sm capitalize" aria-live="polite">{monthFormat.format(new Date(start))}</strong>
        <button type="button" aria-label="Следующий месяц" disabled={month>=today.slice(0,7)} onClick={()=>setMonth(value=>monthAt(value,1))}
          className={`${focus} grid h-8 w-8 place-items-center hover:bg-[#EDF0F4] disabled:opacity-40`}><ChevronRight size={17} aria-hidden="true"/></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {weekdays.map(day=><span key={day} className="text-[11px] text-[#626879]">{day}</span>)}
        {Array.from({length:spaces},(_,index)=><span key={index} aria-hidden="true"/>)}
        {Array.from({length:days},(_,index)=>{
          const day=shiftDay(start,index);
          const date=new Date(day);
          const selected=anchor?day===anchor:day>=period.from&&day<=period.to;
          const endpoint=selected&&(day===anchor||day===period.from||day===period.to);
          return <button key={day} type="button" onClick={()=>selectDay(day)} aria-pressed={selected} aria-label={long.format(date)}
            disabled={day>today||!!first&&day<first}
            className={`${focus} h-8 text-xs tabular-nums disabled:opacity-40 ${endpoint?"bg-[#D5E6FC] font-semibold text-[#275D9C]":selected?"bg-[#EAF2FE] text-[#275D9C]":"hover:bg-[#EDF0F4]"}`}>{dayNumber.format(date)}</button>;
        })}
      </div>
      <p className={`mt-2 text-xs ${error?"text-[#A6433D]":"text-[#626879]"}`} aria-live="polite">{error||(anchor?"Выберите последний день":"Выберите первый и последний день")}</p>
      {first&&latest&&<p className="mt-1 text-[11px] text-[#626879]">История {displayRange({from:first,to:latest},today)}</p>}
    </section>}
  </div>;
}
