import React,{useEffect,useMemo,useRef,useState} from "react";
import {ChevronRight,ChevronDown} from "lucide-react";
import OzonOrderedProducts from "./OzonOrderedProducts";
import {chartDays,chartMetrics,chartScale,orderBasis} from "./lib/summaryChart";
import {ORDER_PREVIEW_LIMIT} from "./lib/ozonOrderStats";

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

function formatPoint(day,item) {
  const value=day[item.field];
  if(item.order)return rub(day[item.id+"Cents"])+" · "+units(day[item.id]);
  if(!Number.isFinite(value))return "—";
  if(item.percent)return value.toLocaleString("ru-RU",{maximumFractionDigits:2})+" %";
  return rub(value);
}

function axisText(value,item) {
  if(item.percent)return value+"%";
  if(item.order&&item.field===item.id)return units(value);
  return Math.abs(value)>=100000?(value/100000).toLocaleString("ru-RU")+"к ₽":rub(value);
}

function DailyChart({days,series}) {
  const chart=useRef(null);
  const [width,setWidth]=useState(500);
  const [active,setActive]=useState(null);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(160,entry.contentRect.width)));
    observer.observe(chart.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(active==null)return;
    const dismiss=event=>{if(!chart.current?.contains(event.target)||event.key==="Escape")setActive(null);};
    document.addEventListener("pointerdown",dismiss);
    document.addEventListener("keydown",dismiss);
    return ()=>{document.removeEventListener("pointerdown",dismiss);document.removeEventListener("keydown",dismiss);};
  },[active!=null]);
  const plotted=series.filter(item=>days.some(day=>Number.isFinite(day[item.field])));
  const finance=plotted.filter(item=>!item.percent&&!item.order);
  const orders=plotted.filter(item=>item.order);
  const percent=plotted.filter(item=>item.percent);
  const main=finance.length?finance:orders.length?orders:percent;
  const split=finance.length>0&&orders.length>0;
  const dual=main!==percent&&percent.length>0;
  const left=55,right=dual?46:6;
  const spacing=(width-left-right)/days.length;
  const x=i=>left+spacing*(i+.5);
  const end=split?325:253;
  const cut=split?174:end;
  const stride=Math.max(1,Math.ceil(24/spacing));
  const point=days[active],selected=point??days[0];
  const tipWidth=Math.min(248,width);
  function inspect(event) {
    const rect=event.currentTarget.getBoundingClientRect();
    const offset=(event.clientX-rect.left)*width/rect.width-left;
    setActive(Math.min(days.length-1,Math.max(0,Math.floor(offset/spacing))));
  }
  function track(items,top,bottom,secondary=false) {
    const {ticks,y}=chartScale(days,items,top,bottom);
    const bar=Math.min(30,spacing*.58);
    return <g>
      {ticks.map(v=><g key={v}>
        {!secondary&&<line x1={left} x2={width-right} y1={y(v)} y2={y(v)}
          stroke={v?"#DCE2ED":"#ABB6C7"} strokeDasharray={v?"3 4":undefined}/>}
        <text x={secondary?width-1:left-6} y={y(v)+4} textAnchor="end"
          fill={secondary&&items.length===1?items[0].color:"#626879"}>{axisText(v,items[0])}</text>
      </g>)}
      {items.map(item=>item.id==="profit"?days.map(({day,profit},i)=>{
        if(!Number.isFinite(profit))return null;
        return <rect key={day} x={x(i)-bar/2} y={Math.min(y(0),y(profit))} rx={Math.min(4,bar/3)}
          width={bar} height={Math.max(profit===0?1:0,Math.abs(y(profit)-y(0)))}
          fill={profit<0?"#E0617B":profit===0?"#A9B2C0":"#2AA68C"} opacity={i===active?1:.7}/>;
      }):<ChartLine key={item.id} days={days} field={item.field} color={item.color}
        area={series.length===1} x={x} y={y} spacing={series.length>2?0:spacing} active={active}/>)}
    </g>;
  }
  return <div ref={chart} className="relative my-2 rounded-md focus-within:ring-2 focus-within:ring-[#477AB1]">
    <svg width="100%" height={end+32} aria-hidden="true" className="block cursor-crosshair touch-pan-y text-[11px] tabular-nums"
      onPointerMove={inspect} onPointerDown={inspect} onPointerCancel={()=>setActive(null)}
      onPointerLeave={event=>{if(event.pointerType==="mouse")setActive(null);}}>
      {point&&<rect x={x(active)-spacing*.47} width={spacing*.94} y="5" height={end} rx="6" fill="#F4F5F7"/>}
      {track(main,14,cut)}
      {dual&&track(percent,14,cut,true)}
      {split&&track(orders,cut+28,end)}
      {days.map(({day},i)=>{
        if(i!==active&&(i%stride||point&&spacing*Math.abs(i-active)<22))return null;
        return <g key={day}>
          {i===active&&<rect x={x(i)-12} y={end+8} width="24" height="22" rx="7" fill="#1E2024"/>}
          <text x={x(i)} y={end+23} textAnchor="middle" fill={i===active?"white":"#626879"}>{day.slice(8)}</text>
        </g>;
      })}
    </svg>
    <input type="range" min="0" max={days.length-1} value={active??0}
      className="sr-only" aria-label="День на графике"
      aria-valuetext={[date(selected.day),...series.map(item=>item.label+" "+formatPoint(selected,item))].join(", ")}
      onFocus={()=>setActive(0)} onBlur={()=>setActive(null)} onChange={event=>setActive(event.target.valueAsNumber)}
      onKeyDown={event=>{if(event.key==="Escape")event.currentTarget.blur();}}/>
    {point&&<div role="tooltip" className="pointer-events-none absolute top-0 z-10 rounded-xl bg-[#1E2023] p-3 text-[11px] text-white shadow-md"
      style={{width:tipWidth,left:Math.max(0,Math.min(width-tipWidth,x(active)>width/2?x(active)-tipWidth-12:x(active)+12))}}>
      <b>{date(point.day)}</b>
      {point.estimated&&series.some(item=>!item.order)&&" · Предварительно"}
      {series.map(item=><div key={item.id} className="mt-1 flex flex-wrap justify-between gap-x-1">
        <span>{item.label}</span><b>{formatPoint(point,item)}</b></div>)}
    </div>}
  </div>;
}

function MetricChart({report,stats,market,chartIds,setChartIds,money,setMoney,loading}) {
  const [more,setMore]=useState(false);
  const days=useMemo(()=>chartDays(report,stats,market),[report,stats,market]);
  const active=item=>chartIds.includes(item.id);
  const series=chartMetrics.filter(active).map(item=>({...item,field:item.order&&money?item.id+"Cents":item.id}));
  const orders=series.filter(item=>item.order);
  const hasData=item=>days.some(day=>Number.isFinite(day[item.field]));
  const missing=series.filter(item=>!hasData(item)&&!(loading&&item.id==="orders"));
  const toggle=id=>setChartIds(ids=>ids.includes(id)?ids.filter(other=>other!==id):[...ids,id]);
  const price=market==="ym"?"до скидки":"до СПП";
  const orderLabels=orders.length===2?"Заказы и выкупы":orders[0]?.label;
  return <div className="min-w-0">
    <div role="group" aria-label="Показатели на графике" className="flex flex-wrap gap-1.5 font-semibold">
      {chartMetrics.map((item,i)=>(i<4||more||active(item))&&
        <button key={item.id} type="button" aria-pressed={active(item)} onClick={()=>toggle(item.id)}
          className={"inline-flex min-h-8 items-center gap-1.5 rounded-[9px] px-2.5 focus-visible:outline-[#477AB1] "+
            (active(item)?"bg-[#1E2024] text-white":"bg-[#F4F5F7] text-[#626879] hover:text-black")}>
          {item.id==="profit"?<span className="flex gap-0.5"><i className="h-2.5 w-1 rounded-sm bg-[#2AA68C]"/><i className="h-2.5 w-1 rounded-sm bg-[#E0617B]"/></span>:
            <span className="h-2 w-2 rounded-full" style={{background:item.color}}/>}
          {item.label}
        </button>)}
      {(more||chartMetrics.slice(4).some(item=>!active(item)))&&
        <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}
          className="inline-flex min-h-8 items-center gap-1 rounded-[9px] bg-[#F4F5F7] px-2 text-[#626879] hover:text-black">
          {more?"Скрыть":"Ещё"}<ChevronDown size={14} className={more?"rotate-180":""}/>
        </button>}
    </div>
    {!!orders.length&&<div className="mt-2 flex flex-wrap items-center justify-end gap-2 text-[#626879]">
      <span>{orderLabels}{money&&" "+(market==="wb"&&chartIds.includes("sales")?"в рублях":price)}</span>
      <div role="group" aria-label="Единицы графика" className="flex rounded-[10px] bg-[#F4F5F7] font-semibold">
        {[true,false].map(value=><button type="button" key={String(value)} aria-pressed={money===value}
          className={"h-[30px] w-[42px] rounded-[10px] "+(money===value?"bg-[#1E2024] text-white":"hover:text-black")}
          onClick={()=>setMoney(value)}>{value?"₽":"шт."}</button>)}
      </div>
    </div>}
    {series.some(hasData)?<DailyChart days={days} series={series}/>:
      <p className="py-12 text-center text-[#626879]">{!series.length?"Выберите показатель для графика":
        loading&&chartIds.includes("orders")?"Загружаем заказы…":money&&orders.some(item=>stats[item.id].count)?
        "Нет данных о сумме. Переключитесь на штуки.":"Нет данных по дням"}</p>}
    {missing.length>0&&series.some(hasData)&&<p className={caption}>Нет данных · {missing.map(item=>item.label).join(", ")}</p>}
    {orders.length>0&&<p className={caption}>{[chartIds.includes("orders")&&orderBasis(stats,market),chartIds.includes("sales")&&
      (market==="ym"?"Выкупы по дате доставки, по цене до скидки Маркета, без вычета возвратов":market==="wb"?
      "Выкупы по дате отчёта WB, без вычета возвратов":"Выкупы покупателей по дате начисления Ozon, без вычета возвратов")].filter(Boolean).join(" · ")}</p>}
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

export default function OzonOrderStats({report,history,byCode,codes,market,stats,chartIds,setChartIds,money,setMoney}) {
  const ym=market==="ym";
  const [rankMoney,setRankMoney]=useState(false);
  const {days,orders,byAmount}=stats;
  const ranking=rankMoney?byAmount:stats;
  const amountLabel=ym?"По сумме заказов до скидки":"По сумме заказов до СПП";
  const loading=market==="ozon"&&!history.days&&!history.error;
  const coverage=stat=>stat.count>0&&stat.count<days.length?" ("+stat.count+" из "+days.length+" дн.)":"";
  return <section aria-label="Статистика заказов" className="grid min-w-0 gap-4 border-t border-[#E1E4EA] pt-4 text-xs tabular-nums md:border-l md:border-t-0 md:pl-4 md:pt-0">
    <MetricChart {...{report,stats,market,chartIds,setChartIds,money,setMoney,loading}}/>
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
