import React, {useEffect,useMemo,useState} from "react";
import {ChevronDown,ChevronRight,Image as ImageIcon} from "lucide-react";
import {historyDay} from "./lib/historyPolicy";
import OzonJournalPeriod,{shiftDay} from "./OzonJournalPeriod";

const scopes = [["all","Все"],["item","Товары"],["account","Кабинет"],["pending","К сверке"]];
const scopeNames = Object.fromEntries(scopes);
const kinds = {
  sale:"Реализация",refund:"Возвраты",realization:"Реализация с учётом возвратов",commission:"Комиссия",
  buyout:"Выкупы маркетплейсом",buyoutReturn:"Возвраты после выкупа",
  logistics:"Логистика",advertising:"Реклама",acquiring:"Эквайринг",compensation:"Компенсации",
  account:"Услуги кабинета",other:"Прочие операции",cost:"Себестоимость",
};
const rubles = new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2});
const percent = new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1,minimumFractionDigits:1});
const dates = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const shortDates = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",timeZone:"UTC"});
const lastClosedDay = () => shiftDay(historyDay(),-1);
const numbers = "whitespace-nowrap text-right tabular-nums";
const button = "rounded-lg px-2.5 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]";
const input = "min-w-0 rounded-lg border border-[#C7CDD9] bg-white px-2.5 py-1.5 text-sm text-[#1E2024]";
const subtle = "text-xs text-[#626879]";
const emptyMetric = {profitCents:null,costCents:null,roi:null,margin:null};
const groupOrder = Object.keys(kinds);
const costIssues = {
  "unknown-quantity":"Нет количества в начислении",
  "unknown-sku":"SKU не сопоставлен с товаром",
  "sale-not-found":"Исходная продажа не найдена",
  "no-posting":"У возврата нет номера отправления",
  "ambiguous-sale":"Есть несколько исходных реализаций с разной себестоимостью или датой",
  "no-cost-snapshot":"Себестоимость по этому товару не найдена",
};
const exclusions = {
  "missing-tax":"Вне ЧП · нет суммы налога",
  "missing-product-day-cost":"Вне ЧП · у товара есть операция без себестоимости за этот день",
};
const money = (cents,signed=false) => cents==null?"—":(signed&&cents>0?"+":"")+rubles.format(cents/100);
const dateLabel = day => dates.format(new Date(day+"T12:00:00Z"));
const shortDay = day => shortDates.format(new Date(day+"T12:00:00Z"));
const tone = value => value<0?"text-[#A6433D]":value>0?"text-[#08745D]":"";
const operationAmount = row => row.cents;
const includedCostAmount = part => part.included&&part.costCents!=null?-part.costCents:null;

function recentPeriod() {
  const to=lastClosedDay();
  return {from:shiftDay(to,-13),to};
}

function Efficiency({metric,scope,missingDays,coverage}) {
  const stats=[
    [metric.partial?"ЧП по учтённым операциям":"ЧП",money(metric.profitCents,true),metric.profitCents,
      "Начисления за вычетом себестоимости и налога"],
    ["ROI",metric.roi==null?"—":percent.format(metric.roi)+" %",metric.roi,"Чистая прибыль / себестоимость с учётом возвратов"],
    ["Маржинальность",metric.margin==null?"—":percent.format(metric.margin)+" %",metric.margin,
      metric.missingBeforeSpp?"Для части учтённых операций Ozon не передал цену до СПП":
        `Чистая прибыль / продажи и выкупы по цене до СПП за вычетом возвратов${metric.beforeSppCents>0?` (${money(metric.beforeSppCents)})`:""}`],
  ];
  const notices=[
    missingDays.length>0&&`В сводке отсутствуют начисления за ${missingDays.map(shortDay).join(", ")}.`,
    coverage.buyoutMissingDays?.length>0&&`Выкупы и возвраты требуют загрузки или сверки за ${coverage.buyoutMissingDays.length} дн.`,
    metric.missingCost>0&&`Строки по товарам и датам без себестоимости — ${metric.missingCost}.`,
    metric.missingTax>0&&"Часть операций исключена из ЧП из-за отсутствия суммы налога.",
    metric.accrualsCents!=null&&metric.partial&&
      `В расчёте ЧП начисления ${money(metric.accrualsCents)}, себестоимость ${money(metric.costCents)}, налог ${money(metric.taxCents)}.`,
    metric.excludedAccrualsCents!==0&&metric.excludedAccrualsCents!=null&&
      `Сумма начислений вне расчёта ЧП — ${money(metric.excludedAccrualsCents)}.`,
    metric.approximate&&"Часть данных предварительная.",
    coverage.productsIncomplete&&"Часть операций ожидает товарной привязки.",
  ].filter(Boolean);
  return <section className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[#E1E4EA] px-3 py-2.5 sm:px-4"
    aria-label={"Эффективность "+scope+" за период"}>
    <dl className="flex flex-wrap gap-x-5 gap-y-1">
      {stats.map(([label,value,amount,tip])=><div key={label} className="flex items-baseline gap-1.5" title={tip}>
        <dt className={subtle}>{label}</dt>
        <dd className={`font-semibold tabular-nums sm:text-base ${(metric.approximate||metric.partial)&&amount!=null?"text-[#A6433D]":tone(amount)}`}>{value}</dd>
      </div>)}
    </dl>
    {!!notices.length&&<details className="min-w-0 text-xs open:basis-full">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[#825516]">
        {metric.partial||metric.missingCost>0||metric.missingTax>0||missingDays.length>0?"Неполные данные":"Предварительные данные"}
        <ChevronDown size={12} aria-hidden="true"/>
      </summary>
      <p className={`mt-1 ${subtle}`} title={missingDays.map(dateLabel).join(", ")}>{notices.join(" ")}</p>
    </details>}
  </section>;
}

function ProductPicker({products,byCode,query,onQuery,selected,onSelect}) {
  const term=query.trim().toLocaleLowerCase("ru");
  const enriched=products.map(row=>({...row,photo:byCode.get(row.code)?.image,name:byCode.get(row.code)?.name||row.name}));
  const matching=enriched.filter(row=>`${row.code} ${row.name}`.toLocaleLowerCase("ru").includes(term));
  return <aside className="min-w-0 border-b border-[#D9DDE6] pb-2 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-2.5" aria-label="Выбор товара">
    <input className={`${input} w-full`} type="search" aria-label="Поиск товара" placeholder="Название или артикул" value={query} onChange={event=>onQuery(event.target.value)} />
    <div className="mt-1 space-y-0.5 sm:max-h-[65vh] sm:overflow-y-auto">
      {[{code:"",name:"Все товары"},...matching].map(row=><button type="button" key={row.code} aria-pressed={selected===row.code} onClick={()=>onSelect(row.code)}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[#EDF0F4] ${selected===row.code?"bg-[#EAF2FE]":""}`}>
        {row.code&&(row.photo?<img alt="" src={row.photo} loading="lazy" decoding="async" className="h-[43px] w-8 shrink-0 rounded-md bg-[#F4F5F7] object-contain"/>
          :<span className="grid h-[43px] w-8 shrink-0 place-items-center rounded-md bg-[#F4F5F7] text-[#626879]"><ImageIcon size={16} aria-hidden="true"/></span>)}
        <span className="min-w-0 break-words text-xs">
          {row.code&&<span className="block text-[11px] font-semibold text-[#626879]">{row.code}</span>}
          <span className={row.code?"font-semibold":undefined}>{row.name}</span>
        </span>
      </button>)}
      {!matching.length&&<p className={`${subtle} px-2 py-2`}>Товары не найдены</p>}
    </div>
  </aside>;
}

function CostBreakdown({parts,byCode}) {
  const [reviewOnly,setReviewOnly]=useState(false);
  const review=useMemo(()=>parts.filter(part=>!part.included||part.costStatus==="earlier-snapshot"),[parts]);
  const visible=reviewOnly?review:parts;
  return <>
    <div role="group" aria-label="Фильтр себестоимости" className="mb-1 flex flex-wrap gap-1 pl-4">
      {[[false,"Все"],[true,"К проверке · "+review.length]].map(([value,label])=><button type="button" key={label}
        onClick={()=>setReviewOnly(value)} aria-pressed={reviewOnly===value}
        className={`${button} text-xs text-[#275D9C] ${reviewOnly===value?"bg-[#EAF2FE]":"hover:bg-[#EDF0F4]"}`}>{label}</button>)}
    </div>
    {visible.length?<DailyBreakdown key={String(reviewOnly)} rows={visible} amountOf={includedCostAmount}
      renderEntries={rows=><CostEntries parts={rows} byCode={byCode}/>}/>:
      <p className={`${subtle} py-2 pl-4`}>Нет строк к проверке</p>}
  </>;
}

function CostEntries({parts,byCode}) {
  const [limit,setLimit]=useState(25);
  return <div className="pb-2 pl-4 pr-2">
    <ul className="divide-y divide-[#E1E4EA] border-t border-[#E1E4EA]">
      {parts.slice(0,limit).map(part=>{
        const amount=part.costCents==null?null:-part.costCents;
        const productName=part.code&&byCode.get(part.code)?.name;
        const operation=part.archive?`Продано ${part.sold}, возвраты ${part.returned}`:
          (part.kind&&kinds[part.kind])||(part.cents>0?"Продажа":"Возврат");
        const source=part.archive?"МойСклад · архив по дням":part.sourceDay&&
          `${part.costStatus==="earlier-snapshot"?"Более ранний снимок РНП":"РНП на дату продажи"}, ${dateLabel(part.sourceDay)} · ${part.units} шт. × ${money(part.unitCost*100)}`;
        const details=amount==null?(costIssues[part.costStatus]??"Себестоимость не найдена"):
          [source,exclusions[part.exclusion],part.approximate&&part.costStatus!=="earlier-snapshot"&&"Предварительно"].filter(Boolean).join(" · ");
        return <li key={part.id} className="flex items-start justify-between gap-2 py-1.5">
          <div className="min-w-0 break-words">
            <div>{part.code||`SKU ${part.sku}`}{productName&&` · ${productName}`}</div>
            <div className={subtle}>{shortDay(part.day)} · {operation} · {details}</div>
            {part.posting&&<div className={subtle}>Отправление {part.posting}{part.cents<0&&part.saleDay?` · продажа ${dateLabel(part.saleDay)}`:""}</div>}
          </div>
          <span className={`${numbers} ${!part.included?"text-[#626879]":part.approximate?"text-[#A6433D]":tone(amount)}`}>{money(amount,true)}</span>
        </li>;
      })}
    </ul>
    {parts.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+25)} className={`${button} text-[#275D9C]`}>Показать ещё</button>}
  </div>;
}

function groupOperations(rows) {
  const groups=new Map();
  for(const row of rows) {
    const rank=groupOrder.indexOf(row.kind);
    const order=rank<0?groupOrder.length:rank;
    const group=groups.get(row.title)??{title:row.title,order,rows:[],amount:0};
    group.rows.push(row);
    group.amount+=row.cents;
    group.order=Math.min(group.order,order);
    groups.set(row.title,group);
  }
  return [...groups.values()].sort((a,b)=>a.order-b.order||a.title.localeCompare(b.title,"ru"));
}

function DailyBreakdown({rows,amountOf,renderEntries}) {
  const [openDay,setOpenDay]=useState(null);
  const days=useMemo(()=>{
    const byDay=new Map();
    for(const row of rows) {
      const day=byDay.get(row.day)??{date:row.day,amount:null,rows:[]};
      const amount=amountOf(row);
      if(amount!=null)day.amount=(day.amount??0)+amount;
      day.rows.push(row);
      byDay.set(row.day,day);
    }
    return [...byDay.values()].sort((a,b)=>b.date.localeCompare(a.date));
  },[rows,amountOf]);
  return <ul className="divide-y divide-[#E1E4EA] pb-2 pl-4 pr-2" aria-label="Детализация по дням">
    {days.map(day=>{
      const expanded=openDay===day.date;
      return <li key={day.date}>
        <button type="button" title={dateLabel(day.date)} aria-expanded={expanded}
          onClick={()=>setOpenDay(previous=>previous===day.date?null:day.date)}
          className={`${button} flex w-full items-center gap-1.5 text-left hover:bg-[#F4F5F7]`}>
          <ChevronRight className={`shrink-0 text-[#626879] ${expanded?"rotate-90":""}`} size={13} aria-hidden="true"/>
          <span className="flex-1">{shortDay(day.date)}</span>
          <span className={`${numbers} ${tone(day.amount)}`}>{money(day.amount,true)}</span>
        </button>
        {expanded&&renderEntries(day.rows)}
      </li>;
    })}
  </ul>;
}

function OperationBreakdown({rows,byCode,showScope}) {
  const [limit,setLimit]=useState(25);
  return <div className="pb-2 pl-4 pr-2">
    <ul className="divide-y divide-[#E1E4EA] border-y border-[#E1E4EA]">
      {rows.slice(0,limit).map(row=>{
        const name=row.code&&byCode.get(row.code)?.name;
        const details=[row.source,row.ref&&"Начисление "+row.ref,row.posting&&"Отправление "+row.posting,row.sku&&"SKU "+row.sku,row.units&&row.units+" шт.",row.note].filter(Boolean);
        return <li key={row.id} className="flex items-start justify-between gap-2 py-1.5">
          <div className="min-w-0 break-words">
            {row.code?<div>{row.code}{name&&` · ${name}`}</div>:showScope&&<div>{scopeNames[row.scope]}</div>}
            <div className={subtle}>{details.join(" · ")}</div>
          </div>
          <span className={`${numbers} ${tone(row.cents)}`}>{money(row.cents,true)}</span>
        </li>;
      })}
    </ul>
    {rows.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+25)} className={`${button} text-[#275D9C]`}>Показать ещё</button>}
  </div>;
}

function Journal({rows,cost,scope,product,byCode,operationType}) {
  const [open,setOpen]=useState(null);
  const [limit,setLimit]=useState(30);
  const groups=useMemo(()=>groupOperations(rows),[rows]);
  const expanded=open==="cost";
  const subtotal=groups.reduce((sum,group)=>sum+group.amount,0);
  const toggle=id=>setOpen(previous=>previous===id?null:id);
  const rowsWithCosts=cost?.parts.length>0;
  const operationButton="inline-flex items-center gap-1 rounded px-1 py-1 text-left font-semibold hover:bg-[#F4F5F7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1]";
  return <section className="min-w-0 space-y-2" aria-label="Журнал начислений">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {product&&<h3 className="break-words font-semibold">{product.code} · {byCode.get(product.code)?.name||product.name}</h3>}
      {operationType!=="cost"&&rows.length>0&&<div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-semibold">{scope==="all"&&!operationType?"Начисления Ozon":"Начисления Ozon по выборке"}</h3>
        <span className={`font-semibold tabular-nums ${tone(subtotal)}`}>{money(subtotal,true)}</span>
      </div>}
    </div>
    {!groups.length&&!rowsWithCosts?<p className="py-2 text-[#626879]">За выбранный период операций нет</p>:
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-[#F4F5F7] text-xs text-[#626879]">
          <tr><th scope="col" className="px-1.5 py-1.5 text-left sm:px-2">Операция</th>
            <th scope="col" className="px-1.5 py-1.5 text-right sm:px-2">Сумма за период</th></tr>
        </thead>
        <tbody className="divide-y divide-[#E1E4EA] border-b border-[#E1E4EA]">
          {rowsWithCosts&&<>
            <tr>
              <th scope="row" className="px-1.5 py-1.5 text-left sm:px-2">
                <button type="button" onClick={()=>toggle("cost")} aria-expanded={expanded} className={operationButton}>
                  <ChevronRight className={`shrink-0 text-[#626879] ${expanded?"rotate-90":""}`} size={13} aria-hidden="true"/>Себестоимость
                </button>
              </th>
              <td title={cost.partial?"Сумма, учтённая в ЧП":undefined}
                className={`px-1.5 py-1.5 sm:px-2 ${numbers} ${tone(cost.amount)}`}>{money(cost.amount,true)}</td>
            </tr>
            {expanded&&<tr><td colSpan={2}><CostBreakdown parts={cost.parts} byCode={byCode}/></td></tr>}
          </>}
          {groups.slice(0,limit).map(group=>{
            const id="operation:"+group.title;
            const expanded=open===id;
            return <React.Fragment key={id}>
              <tr>
                <th scope="row" className="px-1.5 py-1.5 text-left sm:px-2">
                  <button type="button" onClick={()=>toggle(id)} aria-expanded={expanded} className={operationButton}>
                    <ChevronRight className={`shrink-0 text-[#626879] ${expanded?"rotate-90":""}`} size={13} aria-hidden="true"/>
                    <span className="min-w-0 break-words">{group.title}
                      {group.rows.length>1&&<span className="font-normal text-[#626879]"> · {group.rows.length}</span>}
                    </span>
                  </button>
                </th>
                <td className={`px-1.5 py-1.5 sm:px-2 ${numbers} ${tone(group.amount)}`}>{money(group.amount,true)}</td>
              </tr>
              {expanded&&<tr><td colSpan={2}>
                <DailyBreakdown rows={group.rows} amountOf={operationAmount}
                  renderEntries={rows=><OperationBreakdown rows={rows} byCode={byCode} showScope={scope==="all"}/>}/>
              </td></tr>}
            </React.Fragment>;
          })}
        </tbody>
      </table>
    </div>}
    {groups.length>limit&&<button type="button" className={`${button} text-[#275D9C]`} onClick={()=>setLimit(n=>n+30)}>Показать ещё</button>}
  </section>;
}

export default function OzonFinanceJournal({project,accountId,products}) {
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
  const history=response?.report&&String(response.report.accountId)===String(accountId)?response.report:null;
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
  return <div className="rounded-2xl border border-[#D9DDE6] bg-white text-sm text-[#1E2024]">
    <header className="border-b border-[#E1E4EA] px-3 py-2.5 sm:px-4">
      <h2 className="text-lg font-semibold">Сводка начислений</h2>
      <p className={subtle}>{project==="droprise"?"Дропрайс":"Мелори"} · Ozon</p>
    </header>
    <div className="relative flex flex-wrap items-center gap-2 border-b border-[#E1E4EA] px-3 py-2.5 sm:px-4">
      <div role="group" aria-label="Привязка" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-[#EDF0F4] p-0.5">
        {scopes.map(([id,label])=><button type="button" key={id} onClick={()=>setScope(id)} aria-pressed={scope===id}
          className={`${button} ${scope===id?"bg-white font-semibold shadow-sm":"text-[#626879]"}`}>{label}</button>)}
      </div>
      <OzonJournalPeriod period={period} today={historyDay()} first={history?.first} latest={history?.latest} onChange={setPeriod}/>
      <select aria-label="Тип операции" className={`${input} min-h-9 w-[140px] max-w-full sm:w-44`} value={type} onChange={event=>setType(event.target.value)}>
        <option value="">Все операции</option>{Object.entries(kinds).map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </select>
    </div>
    {!current&&<p role="status" className="p-4 text-[#626879]">Загружаем начисления…</p>}
    {current?.error&&<div className="p-4" role="alert">Не удалось загрузить начисления.
      <button type="button" className={`${button} ml-1 text-[#275D9C]`} onClick={()=>setRetry(n=>n+1)}>Повторить</button></div>}
    {current&&!current.error&&!report&&<p className="p-4 text-[#626879]">Начисления для этого кабинета пока недоступны</p>}
    {report&&<>
      <Efficiency metric={metric} scope={product?`товара ${product.code}`:scope==="item"?"всех товаров":"кабинета"} missingDays={report.missingDays} coverage={report.coverage}/>
      <div className={`grid items-start gap-3 px-3 py-2.5 sm:px-4 ${scope==="item"?"lg:grid-cols-[220px_minmax(0,1fr)]":""}`}>
        {scope==="item"&&<ProductPicker products={product&&!product.metrics?[product,...report.products]:report.products}
          byCode={byCode} query={query} onQuery={setQuery} selected={product?.code??""} onSelect={setCode}/>}
        <Journal key={`${responseKey}:${scope}:${code}:${type}`} rows={rows} cost={cost} scope={scope} product={product} byCode={byCode}
          operationType={type}/>
      </div>
    </>}
  </div>;
}
