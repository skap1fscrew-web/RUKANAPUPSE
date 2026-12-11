import React, {useEffect,useMemo,useState} from "react";
import {ChevronRight,Image as ImageIcon} from "lucide-react";
import {historyDay} from "./lib/historyPolicy";

const scopes = [["all","Все"],["item","Товары"],["account","Кабинет"],["pending","К сверке"]];
const scopeNames = Object.fromEntries(scopes);
const kinds = {
  sale:"Реализация",refund:"Возвраты",realization:"Реализация с учётом возвратов",commission:"Комиссия",
  logistics:"Логистика",advertising:"Реклама",acquiring:"Эквайринг",compensation:"Компенсации",
  account:"Услуги кабинета",other:"Прочие операции",cost:"Себестоимость",
};
const rubles = new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2});
const percent = new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1,minimumFractionDigits:1});
const dates = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const lastClosedDay = () => shiftDay(historyDay(),-1);
const numbers = "whitespace-nowrap text-right tabular-nums";
const button = "rounded-lg px-2.5 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]";
const input = "min-w-0 rounded-lg border border-[#C7CDD9] bg-white px-2.5 py-1.5 text-sm text-[#1E2024]";
const subtle = "text-xs text-[#626879]";
const emptyMetric = {profitCents:null,costCents:null,roi:null,margin:null};
const money = (cents,signed=false) => cents==null?"—":(signed&&cents>0?"+":"")+rubles.format(cents/100);
const dateLabel = day => dates.format(new Date(day+"T12:00:00Z"));
const tone = value => value<0?"text-[#A6433D]":value>0?"text-[#08745D]":"";

function shiftDay(day,offset) {
  return new Date(Date.parse(day)+offset*86400000).toISOString().slice(0,10);
}

function recentPeriod() {
  const to=lastClosedDay();
  return {from:shiftDay(to,-13),to};
}

function Efficiency({metric,scope,missingDays,coverage}) {
  const stats=[
    ["ЧП",money(metric.profitCents,true),metric.profitCents,"Начисления за вычетом себестоимости и налога"],
    ["ROI",metric.roi==null?"—":percent.format(metric.roi)+" %",metric.roi,"Чистая прибыль / себестоимость с учётом возвратов"],
    ["Маржинальность",metric.margin==null?"—":percent.format(metric.margin)+" %",metric.margin,"Чистая прибыль / реализация с учётом возвратов"],
  ];
  const notices=[
    missingDays.length>0&&`Нет начислений в источнике за ${missingDays.length} дн.`,
    metric.missingCost>0&&"Себестоимость доступна частично.",
    metric.missingTax>0&&"Налог рассчитан частично.",
    metric.partial&&metric.profitCents!=null&&"Показатели рассчитаны по операциям с доступной себестоимостью и налогом.",
    metric.approximate&&"Часть данных предварительная.",
    coverage.productsIncomplete&&"Часть операций ожидает товарной привязки.",
  ].filter(Boolean);
  return <section className="space-y-2 border-b border-[#E1E4EA] px-3 py-3 sm:px-4" aria-label="Эффективность">
    <h3 className="font-semibold">Эффективность {scope} за период</h3>
    <dl className="grid grid-cols-[1.08fr_.8fr_1.12fr] divide-x divide-[#D9DDE6] rounded-lg bg-[#F4F5F7]">
      {stats.map(([label,value,amount,tip])=><div key={label} className="min-w-0 px-1.5 py-2 sm:px-3" title={tip}>
        <dt className="text-[11px] text-[#626879] sm:text-xs">{label}</dt>
        <dd className={`mt-1 break-words text-sm font-semibold tabular-nums sm:text-lg ${(metric.approximate||metric.partial)&&amount!=null?"text-[#A6433D]":tone(amount)}`}>{value}</dd>
      </div>)}
    </dl>
    {!!notices.length&&<p className={subtle} title={missingDays.map(dateLabel).join(", ")}>{notices.join(" ")}</p>}
  </section>;
}

function ProductPicker({products,byCode,query,onQuery,selected,onSelect}) {
  const term=query.trim().toLocaleLowerCase("ru");
  const enriched=products.map(row=>({...row,photo:byCode.get(row.code)?.image,name:byCode.get(row.code)?.name||row.name}));
  const matching=enriched.filter(row=>`${row.code} ${row.name}`.toLocaleLowerCase("ru").includes(term));
  const sum=enriched.reduce((value,row)=>value+row.accruals,0);
  return <aside className="min-w-0 rounded-xl border border-[#D9DDE6] p-2.5" aria-label="Выбор товара">
    <h3 className="mb-2 font-semibold">Товары</h3>
    <input className={`${input} w-full`} type="search" aria-label="Поиск товара" placeholder="Название или артикул" value={query} onChange={event=>onQuery(event.target.value)} />
    <div className="mt-1 space-y-0.5 sm:max-h-[65vh] sm:overflow-y-auto">
      {[{code:"",name:"Все товары",accruals:sum},...matching].map(row=><button type="button" key={row.code} aria-pressed={selected===row.code} onClick={()=>onSelect(row.code)}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[#EDF0F4] ${selected===row.code?"bg-[#EAF2FE]":""}`}>
        {row.code&&(row.photo?<img alt="" src={row.photo} loading="lazy" decoding="async" className="h-[50px] w-[39px] shrink-0 rounded-md bg-[#F4F5F7] object-contain"/>
          :<span className="grid h-[50px] w-[39px] shrink-0 place-items-center rounded-md bg-[#F4F5F7] text-[#626879]"><ImageIcon size={16} aria-hidden="true"/></span>)}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-1.5 text-xs">
            {row.code?<span className="font-semibold text-[#626879]">{row.code}</span>:<span>{row.name}</span>}
            <span className={`${numbers} ${tone(row.accruals)}`}>{money(row.accruals,true)}</span>
          </span>
          {row.code&&<span className="mt-0.5 block break-words text-xs font-semibold">{row.name}</span>}
        </span>
      </button>)}
      {!matching.length&&<p className={`${subtle} px-2 py-2`}>Товары не найдены</p>}
    </div>
  </aside>;
}

function CostBreakdown({parts}) {
  const [limit,setLimit]=useState(25);
  return <div className="px-3 py-2">
    <h4 className="font-semibold">Продажи и возвраты</h4>
    <ul className="mt-2 divide-y divide-[#E1E4EA]">
      {parts.slice(0,limit).map(part=>{
        const amount=part.included?-part.costCents:null;
        return <li key={part.id} className="flex flex-wrap items-start justify-between gap-x-2 py-2">
          <div className="min-w-0 break-words">
            <div>{dateLabel(part.day)} · {part.code||`SKU ${part.sku}`} · {part.archive?`Продано ${part.sold}, возвраты ${part.returned}`:part.cents>0?"Продажа":"Возврат"}</div>
            <div className={subtle}>
              {!part.included?(part.costCents==null?"Себестоимость не найдена":"Ожидает учёта в ЧП"):part.archive?"МойСклад · архив по дням":
                <>РНП от {dateLabel(part.sourceDay)} · {part.units} шт. × {money(part.unitCost*100)}{part.approximate?" · предварительно":""}</>}
            </div>
            {part.posting&&<div className={subtle}>Отправление {part.posting}{part.cents<0&&part.saleDay?` · продажа ${dateLabel(part.saleDay)}`:""}</div>}
          </div>
          <span className={`${numbers} ${part.approximate?"text-[#A6433D]":tone(amount)}`}>{money(amount,true)}</span>
        </li>;
      })}
    </ul>
    {parts.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+25)} className={`${button} text-[#275D9C]`}>Показать ещё</button>}
  </div>;
}

function OperationDetails({row}) {
  const details=[["Источник",row.source],["Начисление",row.ref],["Отправление",row.posting],["SKU Ozon",row.sku],["Основание",row.note]].filter(([,value])=>value);
  return <dl className="grid grid-cols-2 gap-3 px-3 py-2 sm:grid-cols-3">
    {details.map(([label,value])=><div key={label} className="min-w-0 break-words"><dt className={subtle}>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

function Journal({rows,cost,scope,product,byCode,onDay,operationType}) {
  const [open,setOpen]=useState("");
  const [limit,setLimit]=useState(30);
  const expanded=open==="cost";
  const showScope=!product;
  const columns=showScope?4:3;
  const subtotal=rows.reduce((sum,row)=>sum+row.cents,0);
  const toggle=id=>setOpen(previous=>previous===id?"":id);
  const rowsWithCosts=cost?.parts.length>0;
  return <section className="min-w-0 space-y-2" aria-label="Журнал начислений">
    <div className="space-y-1">
      {product&&<h3 className="break-words font-semibold">{product.code} · {byCode.get(product.code)?.name||product.name}</h3>}
      {!product&&scope!=="all"&&<h3 className="font-semibold">{scope==="item"?"Все товары":scopeNames[scope]}</h3>}
      {operationType!=="cost"&&rows.length>0&&<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-semibold">{scope==="all"&&!operationType?"Начисления Ozon":"Начисления Ozon по выборке"}</h3>
        <span className={`text-lg font-semibold tabular-nums ${tone(subtotal)}`}>{money(subtotal,true)}</span>
      </div>}
    </div>
    {!rows.length&&!rowsWithCosts?<p className="py-2 text-[#626879]">За выбранный период операций нет</p>:
    <div className="max-w-full overflow-x-auto rounded-lg border border-[#E1E4EA]">
      <table className={`w-full text-sm ${showScope?"min-w-[420px]":"min-w-[240px]"}`}>
        <thead className="bg-[#F4F5F7] text-xs text-[#626879]">
          <tr><th scope="col" className="px-2 py-2 text-left">Дата</th><th scope="col" className="px-2 py-2 text-left">Операция</th>
            {showScope&&<th scope="col" className="px-2 py-2 text-left">Привязка</th>}
            <th scope="col" className="px-2 py-2 text-right">Сумма</th></tr>
        </thead>
        <tbody className="divide-y divide-[#E1E4EA]">
          {rowsWithCosts&&<>
            <tr className="bg-[#F4F5F7]">
              <td className={`px-2 py-2 ${subtle}`}>За период</td>
              <th scope="row" className="px-2 py-2 text-left">
                <button type="button" onClick={()=>toggle("cost")} aria-expanded={expanded} className="inline-flex items-center gap-1 text-left font-semibold">
                  <ChevronRight className={expanded?"rotate-90":""} size={14} aria-hidden="true"/>Себестоимость
                </button>
                <span className={`block font-normal ${subtle}`}>{cost.partial?"Учтённая часть · в расчёте ЧП":"Внутренний учёт · в расчёте ЧП"}</span>
              </th>
              {showScope&&<td className={`px-2 py-2 ${subtle}`}>Товары</td>}
              <td className={`px-2 py-2 font-semibold ${numbers} ${tone(cost.amount)}`}>{cost.amount==null?"Есть пропуски":money(cost.amount,true)}</td>
            </tr>
            {expanded&&<tr><td colSpan={columns}><CostBreakdown parts={cost.parts}/></td></tr>}
          </>}
          {rows.slice(0,limit).map(row=><React.Fragment key={row.id}>
            <tr>
              <td className="px-2 py-2"><button type="button" onClick={()=>onDay(row.day)} className="text-left text-xs text-[#275D9C] hover:underline">{dateLabel(row.day)}</button></td>
              <th scope="row" className="px-2 py-2 text-left">
                <button type="button" onClick={()=>toggle(row.id)} aria-expanded={open===row.id} className="text-left font-medium hover:underline">{row.title}</button>
                {row.ref&&<span className={`block font-normal ${subtle}`}>Начисление {row.ref}</span>}
              </th>
              {showScope&&<td className={`px-2 py-2 ${subtle}`}>{row.code?byCode.get(row.code)?.name||row.code:scopeNames[row.scope]}
                {row.code&&byCode.has(row.code)&&<span className="block">{row.code}</span>}</td>}
              <td className={`px-2 py-2 ${numbers} ${tone(row.cents)}`}>{money(row.cents,true)}</td>
            </tr>
            {open===row.id&&<tr><td colSpan={columns} className="bg-[#F4F5F7]"><OperationDetails row={row}/></td></tr>}
          </React.Fragment>)}
        </tbody>
      </table>
    </div>}
    {rows.length>limit&&<button type="button" className={`${button} text-[#275D9C]`} onClick={()=>setLimit(n=>n+30)}>Показать ещё</button>}
  </section>;
}

export default function OzonFinanceJournal({project,accountId,marketSelector,products,onShowOrders}) {
  const [period,setPeriod]=useState(recentPeriod);
  const [scope,setScope]=useState("all");
  const [code,setCode]=useState("");
  const [type,setType]=useState("");
  const [query,setQuery]=useState("");
  const [retry,setRetry]=useState(0);
  const [response,setResponse]=useState(null);
  const params=new URLSearchParams({project,...period}).toString();
  const responseKey=`${accountId}:${params}:${retry}`;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/ozon-finance-journal?${params}`,{credentials:"same-origin",signal:controller.signal})
      .then(reply=>{if(!reply.ok)throw new Error();return reply.json();})
      .then(({report})=>{if(!controller.signal.aborted)setResponse({key:responseKey,report});})
      .catch(()=>{if(!controller.signal.aborted)setResponse({key:responseKey,error:true});});
    return ()=>controller.abort();
  },[params,responseKey]);
  const current=response?.key===responseKey?response:null;
  const report=current?.report&&String(current.report.accountId)===String(accountId)?current.report:null;
  const product=scope==="item"&&code?(report?.products.find(row=>row.code===code)??{code,name:code}):null;
  const metric=product?(product.metrics??emptyMetric):scope==="item"?report?.metrics.items:report?.metrics.all;
  const byCode=useMemo(()=>{
    const byCode=new Map((report?.products??[]).map(row=>[row.code,row]));
    for(const row of products) {
      const code=String(row.code??"").split("_")[0];
      if(code)byCode.set(code,{...byCode.get(code),...row});
    }
    return byCode;
  },[products,report]);
  const rows=useMemo(()=>(report?.rows??[]).filter(row=>(scope==="all"||scope===row.scope)&&(!product||row.code===product.code)&&(!type||row.kind===type)),
    [report,scope,product,type]);
  const cost=useMemo(()=>{
    if(!metric||!["all","item"].includes(scope)||type&&type!=="cost")return null;
    const parts=report.costParts.filter(row=>product?row.code===product.code:scope==="all"||row.code);
    return {parts,amount:parts.some(row=>row.included)?-metric.costCents:null,partial:metric.partial};
  },[report,metric,scope,product,type]);
  function applyDates(event) {
    event.preventDefault();
    const [from,to]=["from","to"].map(name=>event.currentTarget.elements[name].value);
    const end=event.currentTarget.elements.to;
    if(from>to||Date.parse(to)-Date.parse(from)>=31*86400000) {
      end.setCustomValidity(from>to?"Конец периода раньше начала":"Выберите до 31 дня включительно");
      end.reportValidity();
      return;
    }
    setPeriod({from,to});
  }
  return <div className="overflow-hidden rounded-2xl border border-[#D9DDE6] bg-white text-sm text-[#1E2024]">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E1E4EA] px-3 py-3 sm:px-4">
      <div><h2 className="text-lg font-semibold">Сводка начислений</h2>
        <p className={subtle}>{project==="droprise"?"Дропрайс":"Мелори"} · Ozon</p></div>
      <div className="flex flex-wrap items-center gap-2">{marketSelector}
        <button type="button" className={`${button} bg-[#EDF0F4] text-[#626879]`} onClick={onShowOrders}>Заказы и остатки</button>
      </div>
    </header>
    <div className="space-y-2 border-b border-[#E1E4EA] px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-end gap-3">
        <form key={params} onSubmit={applyDates} onInput={event=>event.currentTarget.elements.to.setCustomValidity("")} className="flex flex-wrap items-end gap-1.5">
          <label className={`grid gap-1 ${subtle}`}>Дата с<input className={input} name="from" type="date" defaultValue={period.from} max={historyDay()} required/></label>
          <label className={`grid gap-1 ${subtle}`}>Дата по<input className={input} name="to" type="date" defaultValue={period.to} max={historyDay()} required/></label>
          <button type="submit" className={`${button} border border-[#C7CDD9] text-[#275D9C] hover:bg-[#EDF0F4]`}>Применить</button>
        </form>
        <label className={`grid gap-1 ${subtle}`}>Тип операции<select className={input} value={type} onChange={event=>setType(event.target.value)}>
          <option value="">Все типы</option>{Object.entries(kinds).map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </select></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Привязка" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-[#EDF0F4] p-0.5">
          {scopes.map(([id,label])=><button type="button" key={id} onClick={()=>setScope(id)} aria-pressed={scope===id}
            className={`${button} ${scope===id?"bg-white font-semibold shadow-sm":"text-[#626879]"}`}>{label}</button>)}
        </div>
        {report?.first&&report?.latest&&<span className={subtle}>История {dateLabel(report.first)} — {dateLabel(report.latest)}</span>}
      </div>
    </div>
    {!current&&<p role="status" className="p-4 text-[#626879]">Загружаем начисления…</p>}
    {current?.error&&<div className="p-4" role="alert">Не удалось загрузить начисления.
      <button type="button" className={`${button} ml-1 text-[#275D9C]`} onClick={()=>setRetry(n=>n+1)}>Повторить</button></div>}
    {current&&!current.error&&!report&&<p className="p-4 text-[#626879]">Начисления для этого кабинета пока недоступны</p>}
    {report&&<>
      <Efficiency metric={metric} scope={product?`товара ${product.code}`:scope==="item"?"всех товаров":"кабинета"} missingDays={report.missingDays} coverage={report.coverage}/>
      <div className={`grid items-start gap-3 px-3 py-3 sm:px-4 ${scope==="item"?"lg:grid-cols-[235px_minmax(0,1fr)]":""}`}>
        {scope==="item"&&<ProductPicker products={product&&!product.metrics?[{...product,accruals:0},...report.products]:report.products}
          byCode={byCode} query={query} onQuery={setQuery} selected={product?.code??""} onSelect={setCode}/>}
        <Journal key={`${responseKey}:${scope}:${code}:${type}`} rows={rows} cost={cost} scope={scope} product={product} byCode={byCode}
          operationType={type} onDay={day=>setPeriod({from:day,to:day})}/>
      </div>
    </>}
  </div>;
}
