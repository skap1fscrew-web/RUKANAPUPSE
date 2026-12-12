import React, {useEffect,useId,useMemo,useState} from "react";
import {ChevronDown,ChevronRight,Image as ImageIcon,Wallet,TrendingUp,Percent,ShoppingBag,Truck,TriangleAlert,Layers,Package,Store,ListChecks,ListFilter} from "lucide-react";
import {historyDay} from "./lib/historyPolicy";
import DashboardMenu from "./DashboardMenu";
import OzonJournalPeriod,{shiftDay} from "./OzonJournalPeriod";

const scopes = [["all","Все",Layers],["item","Товары",Package],["account","Кабинет",Store],["pending","К сверке",ListChecks]];
const scopeNames = Object.fromEntries(scopes);
const kinds = {
  sale:"Реализация",refund:"Возвраты",realization:"Реализация с учётом возвратов",commission:"Комиссия",
  buyout:"Выкупы маркетплейсом",buyoutReturn:"Возвраты после выкупа",
  logistics:"Логистика",advertising:"Реклама",acquiring:"Эквайринг",compensation:"Компенсации",
  account:"Услуги кабинета",other:"Прочие операции",cost:"Себестоимость",
};
const internalTitle = "Себестоимость и налоги";
const categories = [
  ["sales","Продажи и возвраты"],
  ["buyouts","Выкупы маркетплейсом"],
  ["fees","Комиссии и эквайринг"],
  ["logistics","Логистика"],
  ["ads","Реклама и продвижение"],
  ["services","Услуги кабинета"],
  ["other","Компенсации и прочее"],
  ["internal",internalTitle],
];
const categoryByKind = {
  sale:"sales",refund:"sales",realization:"sales",buyout:"buyouts",buyoutReturn:"buyouts",commission:"fees",
  acquiring:"fees",logistics:"logistics",advertising:"ads",account:"services",
};
const categoryOf = row => row.category??categoryByKind[row.kind]??"other";
const filterKey = (category,title=null) => JSON.stringify([category,title]);
const costTitle = "Себестоимость", taxTitle = "Налог";
const rubles = new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2});
const tenths = new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1,minimumFractionDigits:1});
function tileMoney(cents,signed=false) {
  if(cents==null)return "—";
  const value=Math.abs(cents)<5?0:cents/100;
  return (signed&&value>0?"+":"")+tenths.format(value)+" ₽";
}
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
const displayName = (name,code) => typeof name==="string"&&name.trim()!==code ? name.trim() : "";

function recentPeriod() {
  const to=lastClosedDay();
  return {from:shiftDay(to,-13),to};
}

const dashboards = [
  ["profit","Чистая прибыль"],["roi","ROI"],["margin","Маржинальность"],
  ["realization","Реализация"],["logistics","Средняя логистика"],["penalties","Штрафы"],
];

const tileStyles = {
  profit: [Wallet,"bg-[#FEE8EE] text-[#AA354C]"],
  roi: [TrendingUp,"bg-[#FEEEF0] text-[#AA354C]"],
  margin: [Percent,"bg-[#FDEFF4] text-[#AA354C]"],
  realization: [ShoppingBag,"bg-[#E8F1FC] text-[#3263AE]"],
  logistics: [Truck,"bg-[#F1EDFC] text-[#714BB1]"],
  penalties: [TriangleAlert,"bg-[#FFF1E4] text-[#A65015]"],
};

function DashboardTile({id,label,stat,substitutions}) {
  const {value,amount,quantity,caption,tip}=stat;
  const decimal=value.indexOf(",");
  const [Icon,base]=tileStyles[id];
  const palette=amount>0?"bg-[#E4F6EE] text-[#08745D]":
    amount===0||amount===null?"bg-[#F4F5F7] text-[#626879]":base;
  const [open,setOpen]=useState(false);
  const hintId=useId();
  useEffect(()=>{
    if(!open)return;
    const dismiss=event=>{if(event.key==="Escape")setOpen(false);};
    document.addEventListener("keydown",dismiss);
    return ()=>document.removeEventListener("keydown",dismiss);
  },[open]);
  return <div className={`relative flex min-w-0 flex-col justify-center rounded-[17px] px-3 py-2.5 sm:min-h-[100px] sm:px-4 sm:py-3 ${palette}`}
    onPointerEnter={event=>{if(event.pointerType==="mouse")setOpen(true);}}
    onPointerLeave={event=>{if(event.pointerType==="mouse")setOpen(false);}}>
    <dt>
      <button type="button" aria-describedby={hintId}
        className="flex w-full items-center gap-[7px] text-left text-sm font-semibold tracking-[-0.02em] after:absolute after:inset-0 after:rounded-[17px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[#477AB1]"
        onFocus={event=>{if(event.currentTarget.matches(":focus-visible"))setOpen(true);}}
        onBlur={()=>setOpen(false)}
        onClick={event=>{event.currentTarget.focus({preventScroll:true});setOpen(true);}}>
        <Icon size={16} className="shrink-0" aria-hidden="true"/>
        <span className="mr-auto text-[#1E2024]">{label}</span>
        {substitutions>0&&<span className="inline-flex items-center gap-1 rounded-full bg-[#FFF2D6] px-1.5 py-0.5 text-xs font-semibold text-[#825516]">
          <TriangleAlert size={13} aria-hidden="true"/><span className="sr-only">Подстановок себестоимости — </span>{substitutions}
        </span>}
      </button>
    </dt>
    <dd className="mt-[7px] flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums [container-type:inline-size]">
      <strong className="min-w-0 break-words text-[clamp(16px,12cqi,34px)] font-bold leading-[1.15] tracking-[-0.035em]">
        {decimal<0?value:<>{value.slice(0,decimal)}<span className="text-[0.65em] tracking-[-0.02em]">{value.slice(decimal)}</span></>}
      </strong>
      {quantity!=null&&<span className="ml-auto rounded-[9px] bg-white px-[9px] py-1 text-[13px] font-semibold"><b className="font-bold">{quantity}</b> шт.</span>}
    </dd>
    <dd id={hintId} role="tooltip" hidden={!open}
      className="pointer-events-none absolute left-0 top-full z-10 mt-1 w-full max-w-sm rounded-xl bg-[#1E2024] px-3 py-2 text-left text-xs font-normal text-white shadow-lg">
      {caption&&<span className="mb-1 block font-semibold">{caption}</span>}
      {tip}
    </dd>
  </div>;
}

function readHidden(key) {
  try {
    const saved=key && JSON.parse(localStorage.getItem(key));
    return Array.isArray(saved)?saved:[];
  } catch { return []; }
}

function Efficiency({metric,scope,missingDays,coverage,visible}) {
  const stats={
    profit:{value:tileMoney(metric.profitCents,true),amount:metric.profitCents,
      tip:"Начисления за вычетом себестоимости и налога",caption:metric.partial?"По учтённым операциям":null},
    roi:{value:metric.roi==null?"—":tenths.format(metric.roi)+" %",amount:metric.roi,
      tip:"Чистая прибыль / себестоимость с учётом возвратов"},
    margin:{value:metric.margin==null?"—":tenths.format(metric.margin)+" %",amount:metric.margin,
      tip:metric.missingBeforeSpp?"Для части учтённых операций Ozon не передал цену до СПП":
        `Чистая прибыль / продажи и выкупы по цене до СПП за вычетом возвратов${metric.beforeSppCents>0?` (${money(metric.beforeSppCents)})`:""}`,
      caption:"От цены до СПП"},
    realization:{value:tileMoney(metric.realizationCents),
      quantity:metric.realizationUnits==null?"—":metric.realizationUnits.toLocaleString("ru-RU"),
      tip:"Продажи минус возвраты, без выкупов маркетплейсом и баллов за скидки",caption:"За вычетом возвратов"},
    logistics:{value:tileMoney(metric.averageLogisticsCents),
      tip:"Расходы на логистику за период / количество проданных единиц за вычетом возвратов",caption:"На чистую продажу"},
    penalties:{value:tileMoney(metric.penaltyCents,true),amount:metric.penaltyCents,tip:"Штрафы с учётом корректировок Ozon"},
  };
  const notices=[
    missingDays.length>0&&`В сводке отсутствуют начисления за ${missingDays.map(shortDay).join(", ")}.`,
    coverage.buyoutMissingDays?.length>0&&`Выкупы и возвраты требуют загрузки или сверки за ${coverage.buyoutMissingDays.length} дн.`,
    metric.missingCost>0&&`Строки по товарам и датам без себестоимости — ${metric.missingCost}.`,
    metric.missingTax>0&&"Часть операций исключена из ЧП из-за отсутствия суммы налога.",
    metric.missingBeforeSpp&&"Для части учтённых операций Ozon не передал цену до СПП.",
    metric.accrualsCents!=null&&metric.partial&&
      `В расчёте ЧП начисления ${money(metric.accrualsCents)}, себестоимость ${money(metric.costCents)}, налог ${money(metric.taxCents)}.`,
    metric.excludedAccrualsCents!==0&&metric.excludedAccrualsCents!=null&&
      `Сумма начислений вне расчёта ЧП — ${money(metric.excludedAccrualsCents)}.`,
    metric.approximate&&"Часть данных предварительная.",
    coverage.productsIncomplete&&"Часть операций ожидает товарной привязки.",
  ].filter(Boolean);
  if(!visible.length&&!notices.length)return null;
  const columns=visible.length===1?"grid-cols-1":visible.length===2||visible.length===4?"grid-cols-2":"grid-cols-2 sm:grid-cols-3";
  return <section className="space-y-1.5 px-3 pt-1 sm:px-4"
    aria-label={"Эффективность "+scope+" за период"}>
    {!!visible.length&&<dl className={`grid gap-2 sm:gap-[9px] ${columns}`}>
      {visible.map(([id,label])=><DashboardTile key={id} id={id} label={label} stat={stats[id]}
        substitutions={id==="profit"?metric.substitutedCount:0}/>)}
    </dl>}
    {!!notices.length&&<details className="min-w-0 text-xs open:basis-full">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[#825516]">
        {metric.partial||metric.missingCost>0||metric.missingTax>0||metric.missingBeforeSpp||missingDays.length>0?"Неполные данные":"Предварительные данные"}
        <ChevronDown size={12} aria-hidden="true"/>
      </summary>
      <p className={`mt-1 ${subtle}`} title={missingDays.map(dateLabel).join(", ")}>{notices.join(" ")}</p>
    </details>}
  </section>;
}

function ProductPicker({products,byCode,query,onQuery,selected,onSelect}) {
  const term=query.trim().toLocaleLowerCase("ru");
  const enriched=products.map(row=>({
    ...row,photo:byCode.get(row.code)?.image,name:displayName(byCode.get(row.code)?.name||row.name,row.code),
  }));
  const matching=enriched.filter(row=>`${row.code} ${row.name}`.toLocaleLowerCase("ru").includes(term));
  return <aside className="min-w-0 rounded-xl border border-[#D9DDE6] p-2" aria-label="Выбор товара">
    <p className="mb-1 font-semibold">Товары</p>
    <input className={`${input} w-full`} type="search" aria-label="Поиск товара" placeholder="Название или артикул" value={query} onChange={event=>onQuery(event.target.value)} />
    <div className="mt-1 space-y-0.5 sm:max-h-[65vh] sm:overflow-y-auto">
      {[{code:"",name:"Все товары"},...matching].map(row=><button type="button" key={row.code} aria-pressed={selected===row.code} onClick={()=>onSelect(row.code)}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[#EDF0F4] ${selected===row.code?"bg-[#EAF2FE]":""}`}>
        {row.code&&(row.photo?<img alt="" src={row.photo} loading="lazy" decoding="async" className="h-[43px] w-8 shrink-0 rounded-md bg-[#F4F5F7] object-contain"/>
          :<span className="grid h-[43px] w-8 shrink-0 place-items-center rounded-md bg-[#F4F5F7] text-[#626879]"><ImageIcon size={16} aria-hidden="true"/></span>)}
        <span className="min-w-0 break-words text-xs">
          {row.code&&<span className="block text-[11px] font-semibold text-[#626879]">{row.code}</span>}
          {row.name&&<span className={row.code?"line-clamp-2 font-semibold":undefined} title={row.code?row.name:undefined}>{row.name}</span>}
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
        const productName=displayName(byCode.get(part.code)?.name,part.code);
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
    const category=categoryOf(row);
    if(!groups.has(category))groups.set(category,new Map());
    const byTitle=groups.get(category);
    const rank=groupOrder.indexOf(row.kind);
    const order=rank<0?groupOrder.length:rank;
    const article=byTitle.get(row.title)??{title:row.title,order,rows:[],amount:0};
    article.rows.push(row);
    article.amount+=row.cents;
    article.order=Math.min(article.order,order);
    byTitle.set(row.title,article);
  }
  return new Map([...groups].map(([category,articles])=>[category,
    [...articles.values()].sort((a,b)=>a.order-b.order||a.title.localeCompare(b.title,"ru"))]));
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
        const name=displayName(byCode.get(row.code)?.name,row.code);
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

function Disclosure({title,amount,group=false,amountHint,children}) {
  const [open,setOpen]=useState(false);
  return <div className={group?"rounded-lg":"border-t border-[#E1E4EA]"}>
    <button type="button" onClick={()=>setOpen(value=>!value)} aria-expanded={open}
      className={`${button} flex w-full items-center gap-2 text-left ${group?"bg-[#F4F5F7] font-semibold hover:bg-[#EDF0F4]":"pl-5 hover:bg-[#F4F5F7]"}`}>
      <ChevronRight className={`shrink-0 text-[#626879] ${open?"rotate-90":""}`} size={14} aria-hidden="true"/>
      <span className="min-w-0 flex-1 break-words">{title}</span>
      <span title={amountHint} className={`${numbers} ${tone(amount)}`}>{money(amount,true)}</span>
    </button>
    {open&&children}
  </div>;
}

function Journal({rows,cost,tax,scope,product,byCode,filtered}) {
  const groups=useMemo(()=>groupOperations(rows),[rows]);
  const subtotal=rows.reduce((sum,row)=>sum+row.cents,0);
  const showInternal=!!(cost||tax);
  const name=product&&displayName(byCode.get(product.code)?.name||product.name,product.code);
  return <section className="min-w-0 space-y-2" aria-label="Журнал начислений">
    {product&&<h3 className="break-words font-semibold">{product.code}{name&&` · ${name}`}</h3>}
    {rows.length>0&&<>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-semibold">{scope==="all"&&!filtered?"Начисления Ozon":"Начисления Ozon по выборке"}</h3>
        <span className={`font-semibold tabular-nums ${tone(subtotal)}`}>{money(subtotal,true)}</span>
      </div>
      {categories.map(([id,label])=>{
        const articles=groups.get(id);
        if(!articles?.length)return null;
        const amount=articles.reduce((sum,article)=>sum+article.amount,0);
        return <Disclosure key={id} title={label} amount={amount} group>
          {articles.map(article=><Disclosure key={article.title} title={article.title} amount={article.amount}>
            <DailyBreakdown rows={article.rows} amountOf={operationAmount}
              renderEntries={rows=><OperationBreakdown rows={rows} byCode={byCode} showScope={scope==="all"}/>}/>
          </Disclosure>)}
        </Disclosure>;
      })}
    </>}
    {showInternal&&<section aria-label="Внутренний учёт" className="space-y-2 pt-1">
      <h3 className="font-semibold">Внутренний учёт</h3>
      <Disclosure title={internalTitle} amount={cost?.amount==null&&!tax?null:(cost?.amount??0)+(tax?.amount??0)} group>
        {cost&&<Disclosure title={costTitle} amount={cost.amount} amountHint="Сумма, учтённая в ЧП">
          <CostBreakdown parts={cost.parts} byCode={byCode}/>
        </Disclosure>}
        {tax&&<Disclosure title={taxTitle} amount={tax.amount} amountHint="Налог, учтённый в ЧП">
          <DailyBreakdown rows={tax.parts} amountOf={operationAmount}
            renderEntries={rows=><OperationBreakdown rows={rows} byCode={byCode} showScope/>}/>
        </Disclosure>}
      </Disclosure>
    </section>}
    {!rows.length&&!showInternal&&<p className="py-2 text-[#626879]">За выбранный период операций нет</p>}
  </section>;
}

export default function OzonFinanceJournal({project,accountId,products,userId}) {
  const storageKey=userId==null?null:`${project}:${accountId}:${userId}:ozonDashboards.v1`;
  const [hidden,setHidden]=useState(()=>readHidden(storageKey));
  const isVisible=id=>!hidden.includes(id);
  function toggleDashboard(id) {
    const next=isVisible(id)?[...hidden,id]:hidden.filter(value=>value!==id);
    setHidden(next);
    if(storageKey) {
      try { localStorage.setItem(storageKey,JSON.stringify(next)); }
      catch { /* При запрете записи выбор действует до закрытия сводки. */ }
    }
  }
  const [period,setPeriod]=useState(recentPeriod);
  const [scope,setScope]=useState("all");
  const [code,setCode]=useState("");
  const [type,setType]=useState("");
  const [query,setQuery]=useState("");
  const [retry,setRetry]=useState(0);
  const [response,setResponse]=useState(null);
  const [selectedCategory,selectedArticle]=type?JSON.parse(type):[];
  const operationLabel=selectedArticle || categories.find(([id])=>id===selectedCategory)?.[1] || "Все операции";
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
      const offer=String(row.code??"");
      const code=offer.split("_")[0];
      if(!code)continue;
      const fallback=byCode.get(code);
      const name=displayName(row.name,code);
      byCode.set(code,{...fallback,...row,
        name:name&&name!==offer?name:fallback?.name,
        image:row.image||fallback?.image,
      });
    }
    return byCode;
  },[products,report]);
  const rows=useMemo(()=>(report?.rows??[]).filter(row=>(scope==="all"||scope===row.scope)&&(!product||row.code===product.code)&&
      (!selectedCategory||categoryOf(row)===selectedCategory)&&(!selectedArticle||row.title===selectedArticle)),
    [report,scope,product,selectedCategory,selectedArticle]);
  const options=useMemo(()=>{
    const articles=new Map();
    for(const row of report?.rows??[]) {
      const category=categoryOf(row);
      if(!articles.has(category))articles.set(category,new Set());
      articles.get(category).add(row.title);
    }
    articles.set("internal",new Set([costTitle,taxTitle]));
    if(selectedCategory&&selectedArticle) {
      if(!articles.has(selectedCategory))articles.set(selectedCategory,new Set());
      articles.get(selectedCategory).add(selectedArticle);
    }
    return articles;
  },[report,selectedCategory,selectedArticle]);
  const {cost,tax}=useMemo(()=>{
    if(!report||!metric||!["all","item"].includes(scope)||selectedCategory&&selectedCategory!=="internal")return {};
    const matches=row=>product?row.code===product.code:scope==="all"||row.code;
    const costs=selectedArticle===taxTitle?[]:report.costParts.filter(matches);
    const taxes=selectedArticle===costTitle?[]:(report.taxParts??[]).filter(matches);
    return {
      cost:costs.length?{parts:costs,amount:costs.some(row=>row.included)?-metric.costCents:null}:null,
      tax:taxes.length?{parts:taxes,amount:taxes.reduce((sum,row)=>sum+row.cents,0)}:null,
    };
  },[report,metric,scope,product,selectedCategory,selectedArticle]);
  return <div className="rounded-2xl bg-white text-sm text-[#1E2024]">
    <header className="relative flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3 sm:px-4 lg:flex-nowrap lg:py-3.5">
      <div className="flex items-center gap-3 whitespace-nowrap">
        <h2 aria-label="Сводка начислений" className="text-sm font-bold tracking-[-0.03em]">СВОДКА</h2>
        <p className="text-xs font-semibold text-[#626879]">{project==="droprise"?"Дропрайс":"Мелори"} · Ozon</p>
      </div>
      <div className="order-last flex w-full min-w-0 flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[#626879] lg:order-none lg:w-auto lg:flex-nowrap">
        <div role="group" aria-label="Привязка" className="flex shrink-0 rounded-[10px] bg-[#F5F6F8]">
          {scopes.map(([id,label,Icon])=><button type="button" key={id} onClick={()=>setScope(id)} aria-pressed={scope===id}
            title={label} aria-label={label}
            className={`inline-flex h-8 items-center justify-center gap-[7px] rounded-[10px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#477AB1] ${scope===id?"w-[98px] bg-[#1E2023] font-bold text-white":"w-9 hover:text-[#1E2023]"}`}>
            <Icon size={16} aria-hidden="true"/>{scope===id&&label}
          </button>)}
        </div>
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-[#DFE3EB] lg:block"/>
        <OzonJournalPeriod period={period} today={historyDay()} first={history?.first} latest={history?.latest} onChange={setPeriod}/>
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-[#DFE3EB] lg:block"/>
        <label title={operationLabel} className="relative flex h-8 min-w-0 max-w-[min(100%,240px)] items-center gap-[7px] rounded-[10px] bg-[#F5F6F8] px-[11px] hover:bg-[#E9ECF1] focus-within:outline focus-within:outline-2 focus-within:outline-[#477AB1]">
          <ListFilter size={16} className="shrink-0" aria-hidden="true"/>
          <span className="truncate" aria-hidden="true">{operationLabel}</span>
          <ChevronDown size={14} className="shrink-0" aria-hidden="true"/>
          <select aria-label="Тип операции" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={type} onChange={event=>setType(event.target.value)}>
            <option value="">Все операции</option>
            {categories.map(([id,label])=><optgroup key={id} label={label}>
              <option value={filterKey(id)}>{label} · все статьи</option>
              {[...options.get(id)??[]].sort((a,b)=>a.localeCompare(b,"ru")).map(title=>
                <option key={title} value={filterKey(id,title)}>{title}</option>)}
            </optgroup>)}
          </select>
        </label>
      </div>
      <DashboardMenu toolbar options={dashboards} isVisible={isVisible} onToggle={toggleDashboard}
        hint="Для сводки проекта в этом браузере"/>
    </header>
    {!current&&<p role="status" className="p-4 text-[#626879]">Загружаем начисления…</p>}
    {current?.error&&<div className="p-4" role="alert">Не удалось загрузить начисления.
      <button type="button" className={`${button} ml-1 text-[#275D9C]`} onClick={()=>setRetry(n=>n+1)}>Повторить</button></div>}
    {current&&!current.error&&!report&&<p className="p-4 text-[#626879]">Начисления для этого кабинета пока недоступны</p>}
    {report&&<>
      <Efficiency visible={dashboards.filter(([id])=>isVisible(id))} metric={metric} scope={product?`товара ${product.code}`:scope==="item"?"всех товаров":"кабинета"} missingDays={report.missingDays} coverage={report.coverage}/>
      <div className={`grid items-start gap-3 px-3 py-2.5 sm:px-4 ${scope==="item"?"lg:grid-cols-[220px_minmax(0,1fr)]":""}`}>
        {scope==="item"&&<ProductPicker products={product&&!product.metrics?[product,...report.products]:report.products}
          byCode={byCode} query={query} onQuery={setQuery} selected={product?.code??""} onSelect={setCode}/>}
        <Journal key={`${responseKey}:${scope}:${code}:${type}`} rows={rows} cost={cost} tax={tax} scope={scope} product={product}
          byCode={byCode} filtered={!!type}/>
      </div>
    </>}
  </div>;
}
