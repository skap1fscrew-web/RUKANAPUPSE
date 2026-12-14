import React,{useEffect,useMemo,useRef,useState} from "react";
import {ozonOrderStats} from "./lib/ozonOrderStats";

const series=[
  {key:"orders",label:"Заказано",color:"#2F61B4"},
  {key:"sales",label:"Выкуплено",color:"#08775B",dash:"5 4"},
];
const units=n=>n==null?"—":n.toLocaleString("ru-RU")+" шт.";
const date=day=>day.slice(8)+"."+day.slice(5,7);
const caption="text-[11px] font-medium text-[#626879]";
const title="flex items-baseline justify-between gap-2 text-sm font-semibold";

export function useOrderHistory(params) {
  const [response,setResponse]=useState(null);
  const [retry,setRetry]=useState(0);
  const key=params+":"+retry;
  useEffect(()=>{
    if(!params)return;
    const controller=new AbortController();
    fetch("/api/buyer-price-history?"+params,{credentials:"same-origin",signal:controller.signal})
      .then(reply=>{if(!reply.ok)throw new Error();return reply.json();})
      .then(({days})=>{
        if(!days)throw new Error();
        if(!controller.signal.aborted)setResponse({key,days});
      })
      .catch(()=>{if(!controller.signal.aborted)setResponse({key,error:true});});
    return ()=>controller.abort();
  },[params,key]);
  return {...(response?.key===key?response:null),retry:()=>setRetry(n=>n+1)};
}

function DailyChart({days}) {
  const chart=useRef(null);
  const [width,setWidth]=useState(500);
  const [active,setActive]=useState(null);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(160,entry.contentRect.width)));
    observer.observe(chart.current);
    return ()=>observer.disconnect();
  },[]);
  const peak=Math.max(4,...days.flatMap(day=>[day.orders,day.sales]));
  const power=10**Math.floor(Math.log10(peak/4));
  const step=Math.ceil(peak/(4*power))*power;
  const left=String(step*4).length*7+15, span=width-left-20;
  const x=i=>left+span*(days.length===1?0.5:i/(days.length-1));
  const y=value=>192-182*value/(step*4);
  const labels=Math.min(days.length,Math.max(2,Math.floor(span/54)+1));
  const point=days[active];
  function inspect(event) {
    const rect=event.currentTarget.getBoundingClientRect();
    const offset=(event.clientX-rect.left)*width/rect.width-left;
    setActive(Math.round(Math.min(1,Math.max(0,offset/span))*(days.length-1)));
  }
  const selected=point??days[0];
  return <div ref={chart} className="relative my-2 rounded-md focus-within:ring-2 focus-within:ring-[#477AB1]">
    <svg width="100%" height="218" aria-hidden="true" className="block overflow-visible text-[10px] tabular-nums"
      onPointerMove={inspect} onPointerDown={inspect} onPointerLeave={event=>{if(event.pointerType==="mouse")setActive(null);}}>
      {[0,1,2,3,4].map(i=><g key={i}>
        <line x1={left} x2={width-20} y1={y(i*step)} y2={y(i*step)} stroke="#E3E7EF"/>
        <text x={left-9} y={y(i*step)+4} textAnchor="end" fill="#626879">{i*step}</text>
      </g>)}
      {Array.from({length:labels},(_,i)=>{
        const index=Math.round(i*(days.length-1)/Math.max(1,labels-1));
        return <text key={i} x={x(index)} y="213" fill="#626879" textAnchor="middle">{date(days[index].day)}</text>;
      })}
      {point&&<line x1={x(active)} x2={x(active)} y1="8" y2="192" stroke="#99A2B4"/>}
      {series.map(({key,color,dash})=><g key={key} fill={color}>
        <path stroke={color} fill="none" strokeWidth="2.2" strokeDasharray={dash} strokeLinejoin="round" strokeLinecap="round"
          d={days.map((day,i)=>day[key]==null?"":(days[i-1]?.[key]==null?"M":"L")+x(i)+" "+y(day[key])).join(" ")}/>
        {days.map((day,i)=>day[key]!=null&&<circle key={day.day} cx={x(i)} cy={y(day[key])} r={active===i?4.5:2.7}/>)}
      </g>)}
    </svg>
    <input type="range" min="0" max={days.length-1} value={active??0}
      className="sr-only" aria-label="День на графике"
      aria-valuetext={date(selected.day)+", заказано "+units(selected.orders)+", выкуплено "+units(selected.sales)}
      onFocus={()=>setActive(0)} onBlur={()=>setActive(null)} onChange={event=>setActive(event.target.valueAsNumber)}
      onKeyDown={event=>{if(event.key==="Escape")event.currentTarget.blur();}}/>
    {point&&<div className="pointer-events-none absolute top-0 w-36 rounded-lg bg-[#1E2023] p-2 text-xs text-white shadow-md"
      style={{left:x(active)>width/2?Math.max(0,x(active)-155):Math.min(width-144,x(active)+11)}}>
      <b>{date(point.day)}</b>
      {series.map(({key,label})=><div key={key} className="mt-1 flex justify-between">{label}<b>{units(point[key])}</b></div>)}
    </div>}
  </div>;
}

export default function OzonOrderStats({report,history,byCode,code,itemsOnly}) {
  const stats=useMemo(()=>ozonOrderStats(report,history.days,{code,itemsOnly}),[report,history.days,code,itemsOnly]);
  const {days,top,other,orders}=stats;
  const loading=!history.days&&!history.error;
  const coverage=stat=>stat.count>0&&stat.count<days.length?" ("+stat.count+" из "+days.length+" дн.)":"";
  return <section aria-label="Статистика заказов" className="grid min-w-0 gap-4 py-2 text-xs tabular-nums md:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
    <div className="min-w-0">
      <h3 className={title}>Заказы и выкупы<span className={caption}>По дням · шт.</span></h3>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
        {series.map(({key,label,color,dash})=><div key={key} className="flex items-center gap-1.5 font-semibold text-[#626879]">
          <span className="w-4 border-t-[3px]" style={{borderColor:color,borderStyle:dash?"dashed":"solid"}}/>{label}
          <b className="text-[#1E2024]">{loading&&key==="orders"?"…":units(stats[key].units)}{coverage(stats[key])}</b>
        </div>)}
      </div>
      {orders.count||stats.sales.count?<DailyChart days={days}/>:
        <p className="py-12 text-center text-[#626879]">{loading?"Загружаем заказы…":"Нет данных по дням"}</p>}
      <p className={caption}>Заказы без отмен · Выкупы покупателей по дате начисления Ozon, без вычета возвратов</p>
    </div>
    <div className="min-w-0 border-t border-[#E1E4EA] pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
      <h3 className={title}>Заказанные товары<span className={caption}>{!code&&"Топ-7 · "}шт.</span></h3>
      {loading?<p role="status" className="mt-3">Загружаем заказы…</p>:history.error?
        <p className="mt-3">Не удалось загрузить заказы. <button type="button" className="text-[#275D9C]" onClick={history.retry}>Повторить</button></p>:
        !top.length?<p className="mt-3 text-[#626879]">{!orders.count?"Нет данных о заказах за период":"Нет заказов"+coverage(orders)}</p>:<>
        <ol className="mt-2.5 space-y-2.5 text-[11px] font-semibold">
          {top.map(({code,units:n})=>{
            const name=byCode.get(code)?.name;
            const label=name&&name!==code?code+" · "+name:code;
            return <li key={code}>
              <div className="flex justify-between gap-2"><span className="truncate" title={label}>{label}</span><b>{n.toLocaleString("ru-RU")}</b></div>
              <div className="mt-1 h-1.5 rounded-full bg-[#F4F5F7]">
                <div className="h-full rounded-full bg-[#2F61B4]" style={{width:100*n/top[0].units+"%"}}/>
              </div>
            </li>;
          })}
        </ol>
        {other>0&&<div className="mt-3 flex justify-between font-semibold text-[#626879]">Остальные товары<b className="text-[#1E2024]">{units(other)}</b></div>}
      </>}
    </div>
  </section>;
}
