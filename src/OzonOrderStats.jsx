import React,{useEffect,useMemo,useRef,useState} from "react";
import {ChevronRight} from "lucide-react";
import OzonOrderedProducts from "./OzonOrderedProducts";
import {ozonOrderStats,ORDER_PREVIEW_LIMIT} from "./lib/ozonOrderStats";

const baseSeries=[
  {key:"orders",label:"Заказано",color:"#166bd3",background:"#ecf3fc"},
  {key:"sales",label:"Выкуплено",color:"#6db9f0",background:"#eff7fd"},
];
const rub=n=>n==null?"—":(n/100).toLocaleString("ru-RU",{maximumFractionDigits:2})+" ₽";
const units=n=>n==null?"—":n.toLocaleString("ru-RU")+" шт.";
const date=day=>day.slice(8)+"."+day.slice(5,7);
const caption="text-[11px] font-medium text-[#626879]";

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

function curve(pts){
 return pts.reduce((path,[x,y],i)=>{
  if(!i)return "M"+x+" "+y;
  const [px,py]=pts[i-1],prev=pts[i-2]||pts[i-1],next=pts[i+1]||pts[i];
  const slope=(a,b)=>a*b<=0?0:2*a*b/(a+b);
  const s=i===1?y-py:slope(py-prev[1],y-py);
  const t=i===pts.length-1?y-py:slope(y-py,next[1]-y);
  return path+" C"+(px+(x-px)/3)+" "+(py+s/3)+" "+(x-(x-px)/3)+" "+(y-t/3)+" "+x+" "+y;
 },"");
}

function ChartLine({days,field,color,area,x,y,spacing,active}) {
  const segments=[];
  days.forEach((day,i)=>{
    if (day[field]==null) return;
    if (days[i-1]?.[field]==null) segments.push([]);
    segments.at(-1).push([x(i),y(day[field]),i]);
  });
  return segments.map(points=>{
    const line=curve(points);
    return <g key={points[0][2]} stroke={color} fill="none">
      {area&&<path d={line+" L"+points.at(-1)[0]+" "+y(0)+" L"+points[0][0]+" "+y(0)+" Z"}
        fill={color} fillOpacity=".105" stroke="none"/>}
      <path d={line} strokeWidth={area?1.9:2.35} strokeLinecap="round"/>
      {points.map(([cx,cy,i])=>(points.length===1||active===i||(!area&&spacing>=12))&&
        <circle key={i} cx={cx} cy={cy} r={active===i?4.5:spacing>25?3.2:2.2} strokeWidth="2" fill="white"/>)}
    </g>;
  });
}

function DailyChart({days,money,series}) {
  const chart=useRef(null);
  const [width,setWidth]=useState(500);
  const [active,setActive]=useState(null);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(160,entry.contentRect.width)));
    observer.observe(chart.current);
    return ()=>observer.disconnect();
  },[]);
  const field=key=>money?key+"Cents":key;
  const peak=Math.max(money?300:3,...days.flatMap(day=>series.map(({key})=>day[field(key)])));
  const power=10**Math.floor(Math.log10(peak/3));
  const step=Math.ceil(peak/(3*power))*power;
  const axis=v=>money?(v>=100000?(v/100000).toLocaleString("ru-RU")+" тыс.":(v/100).toLocaleString("ru-RU")+" ₽"):units(v);
  const span=width-11-Math.max(58,axis(step*3).length*6+10);
  const spacing=span/Math.max(1,days.length-1);
  const x=i=>11+(days.length===1?span/2:spacing*i);
  const y=value=>158-140*value/(step*3);
  const stride=Math.max(1,Math.ceil(24/spacing));
  const labels=[];
  for(let i=0;i<days.length-stride;i+=stride)labels.push(i);
  labels.push(days.length-1);
  const point=days[active];
  function inspect(event) {
    const rect=event.currentTarget.getBoundingClientRect();
    const offset=(event.clientX-rect.left)*width/rect.width-11;
    setActive(Math.round(Math.min(1,Math.max(0,offset/span))*(days.length-1)));
  }
  const selected=point??days[0];
  const tipWidth=Math.min(250,width);
  return <div ref={chart} className="relative my-2 rounded-md focus-within:ring-2 focus-within:ring-[#477AB1]">
    <svg width="100%" height="199" aria-hidden="true" className="block cursor-crosshair text-[10px] tabular-nums"
      onPointerMove={inspect} onPointerDown={inspect} onPointerCancel={()=>setActive(null)}
      onPointerLeave={()=>setActive(null)}>
      {[0,1,2,3].map(i=><g key={i}>
        <line x1="0" x2={width} y1={y(i*step)} y2={y(i*step)} stroke="#DCE2ED" strokeDasharray={i?"2 5":undefined}/>
        {i>0&&<text x={width-1} y={y(i*step)-5} textAnchor="end" fill="#626879">{axis(i*step)}</text>}
      </g>)}
      {labels.map(index=>{
        const day=days[index].day;
        const weekend=({0:"вс",6:"сб"})[new Date(day).getUTCDay()];
        return <g key={day} textAnchor="middle" fill="#626879">
          <text x={x(index)} y="175" fill={weekend?"#1E2024":undefined}>{day.slice(8)}</text>
          {weekend&&<text x={x(index)} y="190">{weekend}</text>}
        </g>;
      })}
      {point&&<line x1={x(active)} x2={x(active)} y1="8" y2="158" stroke="#99A2B4"/>}
      {[...series].reverse().map(({key,color})=><ChartLine key={key} days={days} field={field(key)}
        color={color} area={key==="sales"} x={x} y={y} spacing={spacing} active={active}/>)}
    </svg>
    <input type="range" min="0" max={days.length-1} value={active??0}
      className="sr-only" aria-label="День на графике"
      aria-valuetext={[date(selected.day),...series.map(({key,label})=>label+" "+rub(selected[key+"Cents"])+", "+units(selected[key]))].join(", ")}
      onFocus={()=>setActive(0)} onBlur={()=>setActive(null)} onChange={event=>setActive(event.target.valueAsNumber)}
      onKeyDown={event=>{if(event.key==="Escape")event.currentTarget.blur();}}/>
    {point&&<div className="pointer-events-none absolute top-0 rounded-xl bg-[#1E2023] p-3 text-[11px] text-white shadow-md"
      style={{width:tipWidth,left:Math.max(0,Math.min(width-tipWidth,x(active)>width/2?x(active)-tipWidth-12:x(active)+12))}}>
      <b>{date(point.day)}</b>
      {series.map(({key,label})=><div key={key} className="mt-1 flex flex-wrap justify-between gap-x-1">{label}
        <b>{rub(point[key+"Cents"])} · {units(point[key])}</b></div>)}
    </div>}
  </div>;
}

function SummaryCard({seriesItem,stat,money,length,loading}) {
  const {color,label,background}=seriesItem;
  const amount=loading?"…":stat.pricedDays<stat.count?"—":rub(stat.cents);
  const quantity=loading?"…":units(stat.units);
  return <div className="min-w-0 rounded-xl px-3 py-2.5" style={{background}}>
    <div className="flex items-center gap-1.5 font-semibold text-[#626879]">
      <span className="h-[3px] w-4 shrink-0 rounded-full" style={{background:color}}/>{label}
    </div>
    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-1 gap-y-1">
      <b className="text-xl leading-tight tracking-tight">{money?amount:quantity}</b>
      <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#626879]">{money?quantity:amount}</span>
    </div>
    {!loading&&stat.count>0&&(stat.count<length||stat.pricedDays<stat.count)&&
      <div className={caption+" mt-1"}>{stat.pricedDays===stat.count?"Данные за "+stat.count+" из "+length+" дн.":
        (stat.pricedDays?rub(stat.cents)+" за "+stat.pricedDays+" из "+length+" дн.":"Нет данных о сумме")+(stat.count<length?" · шт. за "+stat.count+" дн.":"")}</div>}
  </div>;
}

function OrderAmountGaps({gaps,byCode,market}) {
  const n=gaps.length;
  const noun=n%100>=11&&n%100<=14?"артикулов":n%10===1?"артикул":n%10>=2&&n%10<=4?"артикула":"артикулов";
  return <details className="group mt-1 text-[11px]">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md py-1 font-semibold text-[#99510C] hover:underline [&::-webkit-details-marker]:hidden">
      <ChevronRight className="group-open:rotate-90" size={14} aria-hidden="true"/>
      Неполная сумма · {n} {noun}
    </summary>
    <div className="mt-1 max-h-56 divide-y divide-[#E1E4EA] overflow-y-auto rounded-[10px] bg-[#F5F6F8] px-3">
      {gaps.map(({code,days})=>{
        const name=byCode.get(code)?.name;
        return <div key={code} className="py-2">
          <div className="break-words text-xs font-semibold">{code}{name&&name!==code?" · "+name:""}</div>
          {days.map(({day,units:count,rnpUnits})=><div key={day} className={caption+" mt-1"}>
            {date(day)} · {units(count)} · {market==="ym"?"Нет полной суммы до скидки":"Нет полной суммы до СПП"}
            {rnpUnits!=null&&<div>В РНП за этот день {units(rnpUnits)}, в заказах Ozon — {units(count)}</div>}
          </div>)}
        </div>;
      })}
    </div>
  </details>;
}

export default function OzonOrderStats({ozData,report,history,byCode,codes,market="ozon",provided}) {
  const ym=market==="ym",wb=market==="wb";
  const [money,setMoney]=useState(!ym);
  const series=baseSeries.map(item=>({...item,label:item.key==="orders"?
    (ym?"Заказано до скидки":"Заказано до СПП"):(ym?"Выкуплено":wb?"Выкуплено по отчёту":"Выкуплено до СПП")}));
  const stats=useMemo(()=>provided??ozonOrderStats(report,history.days,{codes,ozData}),[ozData,report,history.days,codes,provided]);
  const [rankMoney,setRankMoney]=useState(false);
  const {days,orders,byAmount}=stats;
  const ranking=rankMoney?byAmount:stats;
  const amountLabel=ym?"По сумме заказов до скидки":"По сумме заказов до СПП";
  const loading=!provided&&!history.days&&!history.error;
  const coverage=stat=>stat.count>0&&stat.count<days.length?" ("+stat.count+" из "+days.length+" дн.)":"";
  return <section aria-label="Статистика заказов" className="grid min-w-0 gap-4 border-t border-[#E1E4EA] pt-4 text-xs tabular-nums md:border-l md:border-t-0 md:pl-4 md:pt-0">
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Заказы и выкупы</h3>
        <div role="group" aria-label="Единицы графика" className="flex rounded-[10px] bg-[#F4F5F7] font-semibold">
          {[true,false].map(value=><button type="button" key={String(value)} aria-pressed={money===value}
            className={"h-[30px] w-[42px] rounded-[10px] "+(money===value?"bg-[#1E2024] text-white":"text-[#626879] hover:text-black")}
            onClick={()=>setMoney(value)}>{value?"₽":"шт."}</button>)}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2.5 min-[440px]:grid-cols-2">
        {series.map(item=><SummaryCard key={item.key} seriesItem={item} stat={stats[item.key]}
          money={money} length={days.length} loading={loading&&item.key==="orders"}/>)}
      </div>
      {series.some(({key})=>stats[key][money?"pricedDays":"count"]>0)?<DailyChart days={days} money={money} series={series}/>:
        <p className="py-12 text-center text-[#626879]">{loading?"Загружаем заказы…":money&&
          (orders.count||stats.sales.count)?"Нет данных о сумме. Переключитесь на штуки.":"Нет данных по дням"}</p>}
      <p className={caption}>Заказы без отмен · {ym?"Выкупы по дате доставки, по цене до скидки Маркета, без вычета возвратов":wb?
        "Выкупы по дате отчёта WB, без вычета возвратов":"Выкупы покупателей по дате начисления Ozon, без вычета возвратов"}</p>
    </div>
    <div className="min-w-0 border-t border-[#E1E4EA] pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Заказанные товары</h3>
        <div className="ml-auto flex items-center gap-2">
          {codes.size!==1&&<span className={caption}>Топ-{ORDER_PREVIEW_LIMIT}</span>}
          <div role="group" aria-label="Сортировка заказанных товаров" className="flex rounded-[10px] bg-[#F4F5F7] font-semibold">
            {[false,true].map(value=>{
              const label=value?amountLabel:"По количеству заказанных товаров";
              return <button type="button" key={label} aria-label={label} title={label} aria-pressed={rankMoney===value}
                className={"h-[30px] w-[42px] rounded-[10px] "+(rankMoney===value?"bg-[#1E2024] text-white":"text-[#626879] hover:text-black")}
                onClick={()=>setRankMoney(value)}>{value?"₽":"шт."}</button>;
            })}
          </div>
        </div>
      </div>
      {loading?<p role="status" className="mt-3">Загружаем заказы…</p>:history.error?
        <p className="mt-3">Не удалось загрузить заказы. <button type="button" className="text-[#275D9C]" onClick={history.retry}>Повторить</button></p>:
        !ranking.top.length?<p className="mt-3 text-[#626879]">{!orders.count?"Нет данных о заказах за период":"Нет заказов"+coverage(orders)}</p>:
        <>
          {orders.count<days.length&&<p className={caption+" mt-1"}>Данные за {orders.count} из {days.length} дн.</p>}
          {ranking.unpriced>0&&<OrderAmountGaps gaps={ranking.gaps} byCode={byCode} market={market}/>}
          <OzonOrderedProducts ranking={ranking} byCode={byCode} metric={rankMoney?"cents":"units"}
            format={rankMoney?rub:units} total={rankMoney?(byAmount.unpriced?null:orders.cents):orders.units}/>
        </>}
    </div>
  </section>;
}
