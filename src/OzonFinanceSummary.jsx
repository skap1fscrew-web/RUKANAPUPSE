import React, {useEffect, useMemo, useState} from "react";
import {CalendarDays, ChevronDown, ChevronRight} from "lucide-react";

const firstDay="2026-10-01",lastDay="2026-10-31";
const sections=[["account","Кабинет"],["products","Товары"],["operations","Операции кабинета"],["orders","Заказы и остатки"]];
const fields={realization:"Реализация за вычетом возвратов",buyout:"Выкуп Ozon",compensation:"Товарные компенсации",
  commission:"Комиссия",logistics:"Логистика",advertising:"Реклама",acquiring:"Эквайринг",other:"Прочие товарные операции"};
const chartFields={quantity:"Штуки",orderedCents:"Сумма заказов",clickCents:"Реклама за клик"};
const formatNumber=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
const formatMoney=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",minimumFractionDigits:0,maximumFractionDigits:2});
const formatDate=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",timeZone:"UTC"});
const formatSnapshot=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Moscow"});
const money=(cents,signed=false)=>cents==null?"—":(signed&&cents>0?"+":"")+formatMoney.format(cents/100);
const dayLabel=day=>formatDate.format(new Date(day+"T00:00:00Z"));
const tableHead="border-b border-[#D9DDE6] bg-[#F4F5F7] text-xs font-semibold text-[#626879]";
const rowStyle="border-b border-[#E1E4EA] last:border-0";
const cell="whitespace-nowrap px-3 py-2 text-right tabular-nums";
const button="rounded-lg px-3 py-2 text-sm font-semibold text-[#626879] hover:bg-[#EDF0F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]";
const pane="min-w-0 rounded-xl border border-[#D9DDE6] bg-white p-3.5";
const selectClass="min-w-0 rounded-lg border border-[#C7CDD9] bg-white px-2.5 py-1.5 text-sm";
const heading="text-sm font-semibold uppercase text-[#626879]";
const tone=value=>value<0?"text-[#A6433D]":value>0?"text-[#08745D]":"";
const sumAmounts=lines=>Object.values(lines||{}).reduce((sum,value)=>sum+value,0);

function Switch({options,selected,onChange,label}) {
  return <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-[#EDF0F4] p-0.5">
    {options.map(([id,text])=><button type="button" key={id} aria-pressed={selected===id} className={`${button} ${selected===id?"bg-white text-[#1E2024] shadow-sm hover:bg-white":""}`} onClick={()=>onChange(id)}>{text}</button>)}
  </div>;
}

function Stat({label,value,hint,color=""}) {
  return <div className={pane}><div className="text-xs text-[#626879]">{label}</div><div className={`mt-1 text-[21px] font-semibold leading-tight tabular-nums ${color}`}>{value}</div>
    {hint&&<div className="mt-1 text-xs text-[#626879]">{hint}</div>}</div>;
}

function Panel({title,action,children}) {
  return <section className={pane}><div className="flex flex-wrap items-center justify-between gap-2"><h3 className={heading}>{title}</h3>{action}</div>{children}</section>;
}

function Lines({rows}) {
  return <dl className="mt-2">{rows.map(([label,value,{total=false,signed=false}={}])=><div key={label} className={`flex items-baseline justify-between gap-2 border-b border-[#E1E4EA] py-1.5 last:border-0 ${total?"font-semibold":""}`}>
    <dt>{label}</dt><dd className="shrink-0 whitespace-nowrap text-right tabular-nums">{money(value,signed)}</dd>
  </div>)}</dl>;
}

function Account({totals,show}) {
  const {realizationCents,buyoutCents,compensationCents,commissionCents,logisticsCents,adCents,acquiringCents,otherCents,itemCents,financeCents,expenses,credits,attributionDifference,pendingCents,profitCents,knownProfitCents,costedProducts}=totals;
  const signed={signed:true};
  return <>
    <div className="grid gap-2.5 lg:grid-cols-[1.4fr_1fr]">
      <Panel title="Экономика товаров" action={<button className={button} onClick={()=>show("products")}>К товарам <span aria-hidden="true">→</span></button>}>
        <Lines rows={[[fields.realization,realizationCents],[fields.compensation,compensationCents,signed],[fields.commission,commissionCents,signed],[fields.logistics,logisticsCents,signed],
          [fields.advertising,adCents,signed],[fields.acquiring,acquiringCents,signed],[fields.other,otherCents,signed],["Начислено по товарам",itemCents,{total:true}],
          ["Выкуп Ozon · справочно",buyoutCents],profitCents===null&&knownProfitCents!==null
            ? [`Прибыль до налогов по товарам с полной себестоимостью (${costedProducts})`,knownProfitCents]
            : ["Прибыль по товарам до налогов",profitCents]]}/>
      </Panel>
      <Panel title="Как получился итог" action={<button className={button} onClick={()=>show("operations")}>К операциям <span aria-hidden="true">→</span></button>}>
        <Lines rows={[[ "Начислено по товарам",itemCents],["Расходы кабинета",expenses,signed],["Корректировка стоимости услуг",credits,signed],
          ["Начисления к сверке",pendingCents,signed],["Разница по рекламе за клик",attributionDifference,signed],["Сальдо начислений Ozon",financeCents,{total:true}]]}/>
        <p className="mt-2 text-xs text-[#626879]">Сальдо относится к датам начислений. Прибыль требует себестоимости и отдельного расчёта налогов.</p>
      </Panel>
    </div>
    <p className="mt-2 text-xs text-[#626879]">Реализация и комиссия взяты из одного начисления Ozon. Оплата за клик по товарам — из отчёта Performance по SKU.</p>
  </>;
}

function ProductDetails({row}) {
  return <div className="grid gap-3 p-3 md:grid-cols-2">
    <div>{Object.keys(fields).filter(key=>key!=="buyout").map(key=><details key={key} className="border-b border-[#E1E4EA] py-1.5 last:border-0">
      <summary className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-1"><ChevronRight aria-hidden="true" size={14}/>{fields[key]}</span><span className="whitespace-nowrap tabular-nums">{money(sumAmounts(row.lines[key]),key!=="realization")}</span>
      </summary>
      <Lines rows={Object.entries(row.lines[key]||{}).map(([label,cents])=>[label,cents,{signed:key!=="realization"}])}/>
    </details>)}</div>
    <Lines rows={[[ "Себестоимость по документам МойСклад",row.costCents],["Выкуп Ozon · справочно",row.buyoutCents],["Начислено Ozon",row.netAccrualCents],["Прибыль до налогов",row.profitCents]]}/>
  </div>;
}

function Products({products,query,setQuery,sort,setSort,expanded,setExpanded}) {
  const arranged=useMemo(()=>{
    const text=query.trim().toLocaleLowerCase("ru");
    const results=products.filter(row=>`${row.code} ${row.name}`.toLocaleLowerCase("ru").includes(text));
    if(sort==="code") return results.sort((a,b)=>a.code.localeCompare(b.code,"ru"));
    return results.sort((a,b)=>a[sort]==null?b[sort]==null?0:1:b[sort]==null?-1:b[sort]-a[sort]);
  },[products,query,sort]);
  const filter=<div className="flex max-w-full flex-wrap items-center gap-2">
    <input type="search" value={query} onChange={event=>setQuery(event.target.value)} aria-label="Поиск товара" placeholder="Название или артикул" className={selectClass}/>
    <select value={sort} onChange={event=>setSort(event.target.value)} aria-label="Сортировка товаров" className={selectClass}>
      <option value="realizationCents">По реализации</option><option value="netAccrualCents">По начислениям</option><option value="profitCents">По прибыли</option><option value="roi">По ROI</option><option value="code">По артикулу</option>
    </select>
  </div>;
  return <Panel title="Экономика по товарам" action={filter}>
    <div className="mt-2 overflow-x-auto"><table className="w-full text-sm"><thead className={tableHead}><tr>
      <th scope="col" className="px-3 py-2 text-left">Товар</th>{["Продано / возвраты, шт.","Реализация","Начислено Ozon","Прибыль до налогов","ROI до налогов"].map(x=><th key={x} scope="col" className={cell}>{x}</th>)}
    </tr></thead><tbody>
      {arranged.map(row=><React.Fragment key={row.code}>
        <tr className={`${rowStyle} ${expanded===row.code?"bg-[#F4F5F7]":""}`}>
          <th scope="row" className="p-0 text-left"><button className="flex min-w-[180px] items-center gap-1.5 px-3 py-2 text-left" aria-expanded={expanded===row.code} onClick={()=>setExpanded(expanded===row.code?"":row.code)}>
            <ChevronRight className={expanded===row.code?"rotate-90":""} aria-hidden="true" size={15}/><span><span className="block text-xs font-normal text-[#626879]">{row.code}</span>{row.name}</span>
          </button></th>
          <td className={cell}>{row.sold} / {row.returned}</td><td className={cell}>{money(row.realizationCents)}</td><td className={cell}>{money(row.netAccrualCents)}</td>
          <td className={`${cell} ${tone(row.profitCents)}`}>{money(row.profitCents)}</td><td className={cell}>{row.roi==null?"—":`${formatNumber.format(row.roi)}%`}</td>
        </tr>
        {expanded===row.code&&<tr className={rowStyle}><td colSpan={6}><ProductDetails row={row}/></td></tr>}
      </React.Fragment>)}
      {!arranged.length&&<tr><td colSpan={6} className="p-4 text-center text-[#626879]">Товары не найдены</td></tr>}
    </tbody></table></div>
  </Panel>;
}

function OperationTable({rows,byDate}) {
  const items=useMemo(()=>{
    if(byDate)return [...rows].sort((a,b)=>b.day.localeCompare(a.day)||a.label.localeCompare(b.label,"ru"));
    const combined=new Map();
    for (const row of rows) {
      const current=combined.get(row.label)||{label:row.label,notes:new Set(),cents:0,count:0};
      current.cents+=row.cents;
      current.count+=row.count;
      if(row.note) current.notes.add(row.note);
      combined.set(row.label,current);
    }
    return [...combined.values()].sort((a,b)=>Math.abs(b.cents)-Math.abs(a.cents)).map(row=>({...row,note:[...row.notes].join(" · ")}));
  },[rows,byDate]);
  if(!items.length)return <p className="mt-2 text-sm text-[#626879]">За этот период операций нет</p>;
  return <div className="mt-2 overflow-x-auto"><table className="w-full text-sm">
    <thead className={tableHead}><tr><th scope="col" className="px-3 py-2 text-left">Операция</th>{byDate&&<th scope="col" className={cell}>Дата начисления</th>}<th scope="col" className={cell}>Записей</th><th scope="col" className={cell}>Сумма</th></tr></thead>
    <tbody>{items.map(row=><tr key={`${row.day||""}:${row.label}:${row.note||""}`} className={rowStyle}>
      <th scope="row" className="px-3 py-2 text-left font-medium">{row.label}{row.note&&<span className="block text-xs font-normal text-[#626879]">{row.note}</span>}</th>
      {byDate&&<td className={cell}>{dayLabel(row.day)}</td>}<td className={cell}>{row.count}</td><td className={`${cell} ${row.cents>0?tone(row.cents):""}`}>{money(row.cents,true)}</td>
    </tr>)}</tbody>
  </table></div>;
}

function Operations({report,grouping,setGrouping}) {
  return <div className="space-y-2.5">
    <Panel title="Операции без товарной привязки" action={<Switch label="Группировка операций" options={[["type","По типам"],["date","По датам"]]} selected={grouping} onChange={setGrouping}/>}>
      <OperationTable rows={report.account} byDate={grouping==="date"}/>
    </Panel>
    <Panel title="Начисления к сверке">
      <p className="mt-2 text-xs text-[#626879]">Эти операции включены в сальдо Ozon. Для распределения по товарам нужна детализация по SKU.</p>
      <OperationTable rows={report.pending} byDate={grouping==="date"}/>
      <Lines rows={[[ "Разница Finance и Performance по оплате за клик",report.totals.attributionDifference,{signed:true}],
        ["Разница двух отчётов Performance по оплате за клик",report.totals.campaignClicksDifference,{signed:true}]]}/>
      <p className="mt-2 text-xs text-[#626879]">Вторая разница показана справочно.</p>
    </Panel>
  </div>;
}

function StockSnapshot({oz,loading,refresh}) {
  const ok=oz?.updatedAt && Number.isFinite(Date.parse(oz.updatedAt)) && !oz.errors?.length && oz.ordersComplete===true;
  const cards=[["На складах Ozon",oz?.stock],["Едут к покупателям",oz?.way?.to],["Едут от покупателей",oz?.way?.from]];
  return <Panel title="Остатки и товары в пути" action={<button className={button} onClick={refresh} disabled={loading}>{loading?"Обновляется…":"Обновить снимок"}</button>}>
    <p className="mt-1 text-xs text-[#626879]">{ok?`Последний снимок · ${formatSnapshot.format(new Date(oz.updatedAt))} МСК`:"Подтверждённый снимок пока недоступен"} · отдельно от выбранного периода</p>
    <div className="mt-2 grid gap-2 sm:grid-cols-3">{cards.map(([label,entry])=><div key={label} className="rounded-lg bg-[#F4F5F7] p-2.5">
      <div className="text-xs text-[#626879]">{label}</div><div className="mt-0.5 font-semibold tabular-nums">{ok&&Number.isFinite(entry?.n)?`${formatNumber.format(entry.n)} шт.${Number.isFinite(entry.sum)?` · ${formatMoney.format(entry.sum)}`:""}`:"—"}</div>
    </div>)}</div>
  </Panel>;
}

function Orders({report,oz,ozLoading,onRefreshOz,metric,setMetric,day,setDay}) {
  const {chart,structure,totals}=report;
  const current=chart.find(item=>item.day===day)||chart.at(-1);
  const top=Math.max(1,...chart.map(item=>item[metric]));
  const topItems=structure.slice(0,4);
  const remaining=totals.quantity-topItems.reduce((sum,item)=>sum+item.quantity,0);
  const ranks=remaining>0?[...topItems,{code:"other",name:"Остальные",quantity:remaining}]:topItems;
  const measure=(value,key)=>key==="quantity"?formatNumber.format(value)+" шт.":money(value);
  return <div className="space-y-2.5">
    <div className="grid gap-2.5 lg:grid-cols-[1.5fr_1fr]">
      <Panel title="Динамика заказов" action={<Switch label="Показатель графика" options={Object.entries(chartFields)} selected={metric} onChange={setMetric}/>}>
        <div className="mt-3 flex items-stretch gap-2">
          <div className="flex h-[122px] shrink-0 flex-col items-end justify-between text-[11px] text-[#626879]"><span>{measure(top,metric)}</span><span>0</span></div>
          <div role="group" aria-label={chartFields[metric]+" по дням"} className="grid h-[122px] min-w-0 flex-1 items-end gap-px border-y border-[#D9DDE6]" style={{gridTemplateColumns:`repeat(${chart.length},minmax(0,1fr))`}}>
            {chart.map(item=><button key={item.day} type="button" aria-pressed={current.day===item.day} aria-label={`${dayLabel(item.day)}, ${measure(item[metric],metric)}`}
              title={`${dayLabel(item.day)} · ${measure(item[metric],metric)}`} onClick={()=>setDay(item.day)} className="flex h-full w-full items-end rounded-t hover:bg-[#EDF0F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]">
              <span aria-hidden="true" className={`w-full rounded-t-sm ${current.day===item.day?"bg-[#477AB1]":"bg-[#BFD5EF]"}`} style={{height:`${item[metric]/top*100}%`}}/>
            </button>)}
          </div>
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-[#626879]"><span>{dayLabel(chart[0].day)}</span><span>{dayLabel(chart.at(-1).day)}</span></div>
        <p className="mt-2 text-xs text-[#626879]" aria-live="polite">{dayLabel(current.day)} · {measure(current.quantity,"quantity")} · {money(current.orderedCents)} · Реклама за клик {money(current.clickCents)}</p>
      </Panel>
      <Panel title="Структура заказов">
        <div className="mt-2 space-y-2">
          {ranks.map(row=>{const share=row.quantity/totals.quantity*100;return <div key={row.code}><div className="flex items-baseline justify-between gap-3">
            <span>{row.name}</span><b className="shrink-0 whitespace-nowrap text-right text-xs font-semibold tabular-nums">{formatNumber.format(row.quantity)} · {formatNumber.format(share)}%</b>
          </div><div className="mt-1 h-1 rounded bg-[#EDF0F4]"><div aria-hidden="true" className="h-full rounded bg-[#477AB1]" style={{width:`${share}%`}}/></div></div>;})}
          {!ranks.length&&<p className="text-sm text-[#626879]">За этот период заказов нет</p>}
        </div>
      </Panel>
    </div>
    <StockSnapshot oz={oz} loading={ozLoading} refresh={onRefreshOz}/>
  </div>;
}

export default function OzonFinanceSummary({marketSelector,oz,ozLoading,onRefreshOz,initialView="account"}) {
  const [view,setView]=useState(initialView);
  const [period,setPeriod]=useState({from:firstDay,to:lastDay});
  const [response,setResponse]=useState(null),[retry,setRetry]=useState(0);
  const [query,setQuery]=useState(""),[sort,setSort]=useState("realizationCents"),[expanded,setExpanded]=useState("");
  const [grouping,setGrouping]=useState("type");
  const [metric,setMetric]=useState("quantity"),[day,setDay]=useState("");
  const params=new URLSearchParams({project:"droprise",...period}).toString();
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/ozon-finance-summary?${params}`,{credentials:"same-origin",signal:controller.signal})
      .then(async res=>{if(!res.ok)throw new Error();return res.json();})
      .then(({report})=>{if(!controller.signal.aborted)setResponse({params,retry,report});})
      .catch(()=>{if(!controller.signal.aborted)setResponse({params,retry,error:true});});
    return ()=>controller.abort();
  },[params,retry]);
  const current=response?.params===params&&response.retry===retry?response:null;
  const report=current?.report;
  const t=report?.totals;
  const periodLabel=period.from===period.to?`${dayLabel(period.to)} 2026`:`${dayLabel(period.from)} — ${dayLabel(period.to)} 2026`;
  const applyDates=event=>{
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const from=data.get("from"),to=data.get("to");
    if(from>to){const end=event.currentTarget.elements.to;end.setCustomValidity("Конец периода раньше начала");end.reportValidity();return;}
    event.currentTarget.closest("details").open=false;
    setPeriod({from,to});
  };
  return <div className="space-y-2.5 text-sm text-[#1E2024]">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="text-lg font-semibold">Сводка</h2><p className="text-xs text-[#626879]">Дропрайс · Ozon · ИП Москвин</p></div>
      <div className="flex flex-wrap items-center gap-2">
      {marketSelector}
      <details className="relative">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-[#C7CDD9] bg-white px-3 py-2"><CalendarDays size={15} aria-hidden="true"/>{periodLabel}<ChevronDown size={14} aria-hidden="true"/></summary>
        <form key={params} onSubmit={applyDates} onInput={event=>event.currentTarget.elements.to.setCustomValidity("")} className={`${pane} absolute right-0 top-full z-10 mt-1 flex w-60 max-w-[85vw] flex-col gap-2 shadow-lg`}>
          <label className="flex items-center justify-between gap-2">С <input name="from" type="date" defaultValue={period.from} min={firstDay} max={lastDay} required className={selectClass}/></label>
          <label className="flex items-center justify-between gap-2">По <input name="to" type="date" defaultValue={period.to} min={firstDay} max={lastDay} required className={selectClass}/></label>
          <button type="submit" className="rounded-lg bg-[#1E2024] px-3 py-2 font-semibold text-white">Применить</button>
        </form>
      </details>
      </div>
    </div>
    <Switch label="Виды сводки Ozon" options={sections} selected={view} onChange={setView}/>
    {!current&&<p role="status" className={pane}>Загружаем данные за выбранный период…</p>}
    {current?.error&&<div role="alert" className={pane}>Не удалось загрузить сводку.<button className={button} onClick={()=>setRetry(x=>x+1)}>Повторить</button></div>}
    {current&&!current.error&&!report&&<p className={pane}>Октябрьская выгрузка для этого кабинета ещё не загружена.</p>}
    {report&&<>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {view==="operations"?<>
          <Stat label="Расходы кабинета" value={money(t.expenses,true)}/><Stat label="Корректировки услуг" value={money(t.credits,true)}/><Stat label="Итого операций кабинета" value={money(t.expenses+t.credits,true)}/>
        </>:view==="orders"?<>
          <Stat label="Заказано" value={`${formatNumber.format(t.quantity)} шт.`} hint="Без отменённых отправлений"/>
          <Stat label="Сумма заказов" value={money(t.orderedCents)} hint="До скидки Ozon"/>
          <Stat label="Реклама за клик" value={money(t.clickCents)} hint={t.orderedCents>0?`Доля в сумме заказов ${formatNumber.format(100*t.clickCents/t.orderedCents)}%`:undefined}/>
        </>:<>
          <Stat label="Реализация" value={money(t.realizationCents)} hint="За вычетом возвратов"/>
          <Stat label="Начислено по товарам" value={money(t.itemCents)} hint="После услуг и товарной рекламы"/>
          <Stat label="Сальдо начислений Ozon" value={money(t.financeCents)} hint={`${formatNumber.format(t.transactions)} начислений`}/>
        </>}
      </div>
      {(view==="account"||view==="products")&&t.costCoverage<t.costNeeded&&<p className="rounded-lg bg-[#F4F5F7] px-3 py-2 text-xs text-[#626879]">
        Себестоимость подтверждена для {t.costCoverage} из {t.costNeeded} сочетаний «товар × день» с продажами и возвратами. Прибыль и ROI учитывают сопоставленные начисления и себестоимость до налогов.
      </p>}
      {view==="account"&&<Account totals={t} show={setView}/>}
      {view==="products"&&<Products products={report.products} {...{query,setQuery,sort,setSort,expanded,setExpanded}}/>}
      {view==="operations"&&<Operations report={report} {...{grouping,setGrouping}}/>}
      {view==="orders"&&<Orders {...{report,oz,ozLoading,onRefreshOz,metric,setMetric,day,setDay}}/>}
      {view==="account"&&t.buyoutCents==null&&<p className="text-xs text-[#626879]">Отдельный отчёт по выкупам Ozon за этот период пока недоступен.</p>}
    </>}
  </div>;
}
