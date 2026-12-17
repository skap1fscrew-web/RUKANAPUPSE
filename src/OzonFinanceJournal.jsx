import {summarize as summarizeRedemption} from "../server/actual-redemption.mjs";
import {useActualRedemption,actualPercent,actualReason,actualFormula} from "./lib/useActualRedemption";
import {ozonOrderStats} from "./lib/ozonOrderStats";
import {orderTile} from "./lib/summaryChart";
import {marketSummary} from "./lib/marketSummary";
import React, {useEffect,useId,useMemo,useRef,useState} from "react";
import {X,ChevronDown,ChevronRight,Wallet,TrendingUp,Percent,ShoppingBag,ShoppingCart,Megaphone,PieChart,Truck,TriangleAlert,Store,ListChecks,Undo2,ReceiptText} from "lucide-react";
import {ozonTaxTile} from "./lib/ozonTaxTile";
import {accountGroups,journalTiles,operationCount,operationLabel} from "./lib/journalTiles";
import "./OzonAccountGroups.css";
import {advertisingMetrics,categoryOf} from "./lib/ozonJournalAds";
import {journalWarnings} from "./lib/ozonJournalWarnings";
import {historyDay} from "./lib/historyPolicy";
import OzonOrderStats,{useOrderHistory} from "./OzonOrderStats";
import OzonProductFilter from "./OzonProductFilter";
import {filterOzonJournal} from "./lib/ozonJournalFilter";
import DashboardMenu from "./DashboardMenu";
import {dashboardOrder} from "./lib/dashboardOrder";
import {marketplaceBuyouts} from "./lib/marketplaceBuyouts";
import {ozonReturns} from "./lib/ozonReturns";
import OzonJournalPeriod,{shiftDay} from "./OzonJournalPeriod";

const scopeNames = {account:"Кабинет",pending:"К сверке",item:"Товары"};
const kinds = {
  sale:"Реализация",refund:"Возвраты",realization:"Реализация с учётом возвратов",commission:"Комиссия",
  buyout:"Выкупы маркетплейсом",buyoutReturn:"Возвраты после выкупа",
  logistics:"Логистика",advertising:"Реклама",acquiring:"Эквайринг",compensation:"Компенсации",
  account:"Услуги кабинета",other:"Прочие операции",cost:"Себестоимость",
};
const categories = [
  ["sales","Продажи и возвраты"],
  ["buyouts","Выкупы маркетплейсом"],
  ["fees","Комиссии и эквайринг"],
  ["logistics","Логистика"],
  ["ads","Реклама и продвижение"],
  ["services","Услуги кабинета"],
  ["other","Компенсации и прочее"],
];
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
const subtle = "text-xs text-[#626879]";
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

const commonDashboards = [
  ["orders","Заказы до СПП"],
  ["profit","Чистая прибыль"],["realization","Реализация"],
  ["roi","ROI"],["margin","Маржинальность"],
  ["adSpend","Расходы на рекламу"],["adRatio","ДРР от реализации"],
  ["logistics","Средняя логистика"],["penalties","Штрафы"],
];
const journalOptions = [
  ["account",scopeNames.account],["pending",scopeNames.pending],
];

const ozonLabels=Object.fromEntries(commonDashboards);
const ozonDashboards=[
  ["profit",ozonLabels.profit],["roi",ozonLabels.roi],
  ["margin",ozonLabels.margin],["orders",ozonLabels.orders],
  ["realization",ozonLabels.realization],["returns","Возвраты"],
  ["marketplaceBuyouts","Выкупы маркетплейсом"],["logistics",ozonLabels.logistics],
  ["adSpend",ozonLabels.adSpend],["adRatio",ozonLabels.adRatio],["penalties",ozonLabels.penalties],
  ["tax",taxTitle],["actualRedemption","% выкупа · факт"],
];
const dashboardLabels=Object.fromEntries([...ozonDashboards,...journalOptions]);
const fixedOptions=[["statistics","График и заказанные товары"]];

const tileStyles = {
  orders:[ShoppingCart,"bg-[#EBF3FF] text-[#166BD3]"],
  profit: [Wallet,"bg-[#FEE8EE] text-[#AA354C]"],
  roi: [TrendingUp,"bg-[#FEEEF0] text-[#AA354C]"],
  margin: [Percent,"bg-[#FDEFF4] text-[#AA354C]"],
  realization: [ShoppingBag,"bg-[#E8F1FC] text-[#3263AE]"],
  adSpend: [Megaphone,"bg-[#FFF2E4] text-[#AD5618]"],
  adRatio: [PieChart,"bg-[#FFF2E4] text-[#AD5618]"],
  logistics: [Truck,"bg-[#F1EDFC] text-[#714BB1]"],
  penalties: [TriangleAlert,"bg-[#FFF1E4] text-[#A65015]"],
};

function TileValue({value}) {
  const decimal=value.indexOf(",");
  return <strong className="min-w-0 break-words text-[clamp(14px,12cqi,20px)] font-bold leading-[1.15] tracking-[-0.035em]">
    {decimal<0?value:<>{value.slice(0,decimal)}<span className="text-[0.65em] tracking-[-0.02em]">{value.slice(decimal)}</span></>}
  </strong>;
}

function DashboardTile({id,label,stat,onSelect}) {
  const {value,amount,quantity,caption,tip}=stat;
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
  return <div className={`relative flex min-w-0 flex-col justify-center rounded-[10px] px-2 py-2 sm:px-3 sm:py-[9px] ${palette}`}
    onPointerEnter={event=>{if(event.pointerType==="mouse")setOpen(true);}}
    onPointerLeave={event=>{if(event.pointerType==="mouse")setOpen(false);}}>
    <dt>
      <button type="button" aria-describedby={hintId}
        className="flex w-full items-center gap-1.5 text-left text-xs font-semibold tracking-[-0.02em] after:absolute after:inset-0 after:rounded-[10px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[#477AB1]"
        onFocus={event=>{if(event.currentTarget.matches(":focus-visible"))setOpen(true);}}
        onBlur={()=>setOpen(false)}
        onClick={event=>{event.currentTarget.focus({preventScroll:true});setOpen(true);onSelect?.(id);}}>
        <Icon size={14} className="hidden shrink-0 sm:block" aria-hidden="true"/>
        <span className="mr-auto text-[#1E2024]">{label}</span>
      </button>
    </dt>
    <dd className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums [container-type:inline-size]">
      <TileValue value={value}/>
      {stat.reason&&<span className="text-[11px] font-medium">{stat.reason}</span>}
      {quantity!=null&&<span className="ml-auto rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold"><b className="font-bold">{quantity}</b> шт.</span>}
    </dd>
    <dd id={hintId} role="tooltip" hidden={!open}
      className="pointer-events-none absolute left-0 top-full z-10 mt-1 w-full max-w-sm rounded-xl bg-[#1E2024] px-3 py-2 text-left text-xs font-normal text-white shadow-lg">
      {caption&&<span className="mb-1 block font-semibold">{caption}</span>}
      {tip}
    </dd>
  </div>;
}

function readDashboardList(key) {
  try {
    const saved=key && JSON.parse(localStorage.getItem(key));
    return Array.isArray(saved)?saved:[];
  } catch { return []; }
}

function WarningRow({label,value}) {
  return <div className="flex items-center justify-between gap-2">
    <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    <b className="max-w-[57%] shrink-0 text-right [overflow-wrap:anywhere]">{value}</b>
  </div>;
}

function JournalWarnings({report,metric,itemsOnly}) {
  const issues=useMemo(()=>journalWarnings(report,metric,itemsOnly),[report,metric,itemsOnly]);
  const [open,setOpen]=useState(false);
  const shell=useRef(null),trigger=useRef(null);
  const panelId=useId();
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(()=>{
    if(!open)return;
    const outside=event=>{if(!shell.current?.contains(event.target))setOpen(false);};
    const escape=event=>{if(event.key==="Escape"){event.stopPropagation();close();}};
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    document.addEventListener("keydown",escape,true);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
      document.removeEventListener("keydown",escape,true);
    };
  },[open]);
  if(!issues)return null;
  const {incomplete,missingDays,buyouts,monthly,costs,unallocated}=issues;
  const title=incomplete?"Неполные данные":"Предварительные данные";
  const rows=[
    missingDays.length>0&&["Нет начислений",missingDays.map(shortDay).join(", ")],
    buyouts.length>0&&["Выкупы и возвраты требуют загрузки или сверки",buyouts.map(shortDay).join(", ")],
    monthly.length>0&&["Выкупы из месячного отчёта требуют сверки по дням",monthly.map(shortDay).join(", ")],
    metric.missingCost>0&&["Без себестоимости",rowCount(metric.missingCost)],
    metric.missingTax>0&&["Вне ЧП из-за отсутствия налога",rowCount(metric.missingTax)],
    metric.missingBeforeSpp&&["Цена до СПП","Есть пропуски"],
    unallocated&&["Привязка к товарам","Есть операции без товара"],
    costs.count>0&&["Подстановки себестоимости",rowCount(costs.count)],
    costs.count>0&&costs.cents!=null&&["Сумма подстановок с учётом возвратов",money(costs.cents)],
    !!metric.excludedAccrualsCents&&["Начисления вне расчёта ЧП",money(metric.excludedAccrualsCents)],
  ].filter(Boolean);
  const deduction=cents=>money(cents==null?null:cents===0?0:-cents,true);
  return <div ref={shell} className="relative flex">
    <button ref={trigger} type="button" aria-label={title} title={title} aria-expanded={open}
      aria-controls={open?panelId:undefined} onClick={()=>setOpen(!open)}
      className="task-action-icon rounded-[9px] hover:bg-[#FFF5E3] aria-expanded:bg-[#FFF0D4]">
      <TriangleAlert size={16} aria-hidden="true" className={open?"text-[#985508]":"text-[#B66B09]"}/>
    </button>
    {open&&<section id={panelId} aria-label={title}
      className="absolute -right-[72px] top-full z-[80] mt-2 max-h-[70vh] w-[390px] max-w-[calc(100vw-2.75rem)] overflow-y-auto overscroll-contain rounded-[18px] bg-white p-3 text-xs font-semibold leading-normal tabular-nums text-[#1E2023] shadow-[0_10px_40px_#18243421,0_3px_8px_#18243412] sm:p-[17px] sm:text-[13px]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-bold">{title}</h3>
        <button type="button" aria-label="Закрыть предупреждение" onClick={close} className="rounded-md p-1 text-[#636879] hover:bg-[#EDF0F4]"><X size={16}/></button>
      </div>
      <p className={subtle}>Часть данных за период ещё уточняется</p>
      {!!rows.length&&<div className="mt-3.5 space-y-2 rounded-xl bg-[#FFF5E3] p-3 text-[#844C0A]">
        {rows.map(([label,value])=><WarningRow key={label} label={label} value={value}/>)}
        {costs.count>0&&<p className="text-xs font-medium">Даты и суммы — в разделе «Себестоимость» → «К проверке».</p>}
      </div>}
      {metric.accrualsCents!=null&&<>
        <h4 className="mb-2 mt-4 text-[11.5px] font-bold uppercase tracking-[0.01em] text-[#636879]">Расчёт чистой прибыли</h4>
        <div className="space-y-2 rounded-xl bg-[#F5F6F8] p-3 [&_span]:text-[#626879]">
          <WarningRow label="Учтённые начисления" value={money(metric.accrualsCents)}/>
          <WarningRow label="Себестоимость" value={deduction(metric.costCents)}/>
          <WarningRow label="Налог" value={deduction(metric.taxCents)}/>
        </div>
        <div className={`mt-3 px-3 text-sm font-bold [&_span]:text-[#1E2023] ${tone(metric.profitCents)}`}>
          <WarningRow label="Чистая прибыль" value={money(metric.profitCents,true)}/>
        </div>
      </>}
    </section>}
  </div>;
}

const rowForms={one:"строка",few:"строки",many:"строк"};
const plural=new Intl.PluralRules("ru-RU");
const rowCount=count=>count+" "+(rowForms[plural.select(count)]??"строк");

function JournalTile({id,tile,filtered,expanded,panelId,onToggle}) {
  const {count,cents,partial}=tile;
  const review=id==="pending";
  const Icon=review?ListChecks:Store;
  const badge=count?operationLabel(count):partial?"Нет полных данных":review?"Всё сверено":"Нет операций";
  const palette=review&&count?"bg-[#FFF4DC] text-[#965509]":"bg-[#F4F5F7] text-[#1E2024]";
  return <div className={`relative flex min-w-0 flex-col justify-center rounded-[10px] px-2 py-2 sm:px-3 sm:py-[9px] only:col-span-full ${palette} ${expanded?"ring-1 ring-inset ring-current":""}`}>
    <dt>
      <button type="button" aria-controls={panelId} aria-expanded={expanded} onClick={onToggle}
        className="flex w-full items-center gap-1.5 text-left text-xs font-semibold tracking-[-0.02em] after:absolute after:inset-0 after:rounded-[10px] hover:after:bg-black/[0.03] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[#477AB1]">
        <Icon size={14} className="shrink-0" aria-hidden="true"/>
        <span className="mr-auto text-[#1E2024]">{scopeNames[id]}</span>
        <ChevronDown size={15} aria-hidden="true" className={expanded?"rotate-180":""}/>
      </button>
    </dt>
    <dd className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums [container-type:inline-size]">
      <TileValue value={money(cents,true)}/>
      <span className="ml-auto rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold">{badge}</span>
    </dd>
    {(filtered||partial&&count>0)&&<dd className="mt-1 text-[11px] font-medium">
      {[filtered&&"Все товары",partial&&count>0&&(cents==null?"Сумма неизвестна":"Частично")].filter(Boolean).join(" · ")}
    </dd>}
  </div>;
}

const compactRubles=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
const compactMoney=cents=>cents==null?"—":compactRubles.format(cents/100)+" ₽";

function BreakdownTile({label,index,open,onToggle,show,incomplete,Icon,palette,value,caption,badge,children}) {
  const id=useId();
  // Заголовок занимает место плитки, а детализация идёт под всей парой.
  return <div className="contents">
    <dt className={`relative flex min-w-0 rounded-[10px] [grid-column:inherit] ${incomplete?"bg-[#F4F5F7] text-[#626879]":palette}`}>
      <button type="button" disabled={!show} aria-expanded={show?open:undefined} aria-controls={show?id:undefined}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[10px] px-2 py-2 text-left tabular-nums [container-type:inline-size] sm:px-3 sm:py-[9px] focus-visible:ring-2 focus-visible:ring-[#477AB1]">
        <span className="flex w-full items-center gap-1.5 text-xs font-semibold tracking-[-0.02em]">
          <Icon size={14} className="hidden shrink-0 sm:block" aria-hidden="true"/><span className="mr-auto text-[#1E2024] [overflow-wrap:anywhere]">{label}</span>
          {show&&<ChevronDown size={15} aria-hidden="true" className={`shrink-0 ${open?"rotate-180":""}`}/>}
        </span>
        <TileValue value={value}/>
        {caption&&<span className="order-last text-[11px] font-medium sm:order-none">{caption}</span>}
        {badge&&<span className="ml-auto rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold">{badge}</span>}
      </button>
    </dt>
    <dd id={id} hidden={!open} style={{gridRow:Math.floor(index/2)+2}}
      className="col-span-full min-w-0 rounded-lg bg-white px-2.5 text-xs text-[#1E2024] ring-1 ring-inset ring-[#E2E6EE]">
      {children}
    </dd>
  </div>;
}

const taxNumber=new Intl.NumberFormat("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2});
const taxShare=value=>value==null?"—":taxNumber.format(value)+" %";
const taxAmount=cents=>cents==null?"—":taxNumber.format(cents/100).replace("-","−");
const taxDates=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"});

function TaxRow({title,row}) {
  return <tr className="border-t border-[#E2E6EE]">
    <th scope="row" className="py-2 text-left font-[inherit]">{title}</th>
    <td>{taxAmount(row.base)}</td>
    <td className="font-semibold">{taxAmount(row.cents)}</td>
    <td>{taxShare(row.ratio)}</td>
  </tr>;
}

function TaxTile({report,...props}) {
  const total=useMemo(()=>ozonTaxTile(report),[report]);
  const incomplete=total.cents==null;
  const badge=!incomplete&&<><strong>{taxShare(total.ratio)}</strong> <span className="text-[10.5px] font-medium tracking-[-0.025em]">от реализации до СПП</span></>;
  return <BreakdownTile {...props} Icon={ReceiptText} palette="bg-[#FFF3DA] text-[#9E5508]"
    show={total.rows.length>0} incomplete={incomplete} value={money(total.cents,true).replace("-","−")}
    caption={incomplete?"Недостаточно данных":null} badge={badge}>
    {props.open&&<>
      <h3 className="pt-3 font-semibold">Налог по дням · {taxDates.formatRange(new Date(report.from),new Date(report.to))}</h3>
      <div className="overflow-x-auto">
        <table aria-label="Налог по дням" className="w-full text-right tabular-nums text-[11px] sm:text-xs [&_td]:whitespace-nowrap [&_td]:pl-2">
          <thead className="text-[11px] text-[#626879] [&_th]:font-medium"><tr>
            <th className="py-2 text-left">Дата</th><th>Реализация до СПП, ₽</th><th>Налог, ₽</th><th>Доля</th>
          </tr></thead>
          <tbody>{total.rows.map(row=><TaxRow key={row.day} row={row} title={shortDay(row.day)}/>)}</tbody>
          <tfoot className="font-semibold"><TaxRow title="Итого" row={total}/></tfoot>
        </table>
      </div>
    </>}
  </BreakdownTile>;
}

function ProductBreakdownTile({report,byCode,refund,...props}) {
  const [all,setAll]=useState(false);
  const {rows,cents,units}=useMemo(()=>refund?ozonReturns(report):{
    rows:marketplaceBuyouts(report.costParts),cents:report.metrics.all.marketplaceBuyoutCents,
    units:report.metrics.all.marketplaceBuyoutUnits,
  },[refund,report]);
  const incomplete=cents==null||units==null;
  const caption=incomplete?"Недостаточно данных":refund?null:"В реализации · до СПП";
  const palette=refund?"bg-[#FEE8EE] text-[#AA354C]":"bg-[#F0EBFE] text-[#714BB1]";
  return <BreakdownTile {...props} Icon={refund?Undo2:Store} palette={palette} show={rows.length>0}
    incomplete={incomplete} value={compactMoney(cents)} caption={caption}
    badge={units!=null&&units.toLocaleString("ru-RU")+" шт."}>
      {incomplete&&<p className="pt-2 text-[#626879]">Только доступные операции</p>}
      {refund&&<p className="pt-2 text-[#626879]">По дате начисления Ozon. Суммы уже вычтены из реализации.</p>}
      <table aria-label={props.label} className="w-full text-left tabular-nums">
        <thead className="text-[11px] text-[#626879]"><tr>
          <th className="py-2 font-medium">Товар</th><th className="text-right font-medium">Шт.</th>
          <th className="whitespace-nowrap pl-2 text-right font-medium">{refund?"Возврат":"До СПП"}</th>
        </tr></thead>
        <tbody>{(all?rows:rows.slice(0,5)).map(row=><tr key={row.code} className="border-t border-[#E2E6EE]">
          <td className="py-2 pr-2 [overflow-wrap:anywhere]"><span className="mr-2 text-[#626879]">{row.code}</span>
            {displayName(byCode.get(row.code)?.name,row.code)}</td>
          <td className="text-right">{row.units??"—"}</td>
          <td className="whitespace-nowrap pl-2 text-right font-semibold">{compactMoney(row.cents)}</td>
        </tr>)}</tbody>
      </table>
      {rows.length>5&&<button type="button" className={`w-full border-t py-3 font-semibold ${refund?"text-[#AA354C]":"text-[#714BB1]"}`}
        aria-expanded={all} onClick={()=>setAll(!all)}>{all?"Оставить первые 5":`Показать все (${rows.length})`}</button>}
  </BreakdownTile>;
}

function ActualRedemptionTile({item,...props}) {
  const reason=actualReason(item);
  return <BreakdownTile {...props} Icon={Percent} palette="bg-[#E5F6F0] text-[#00785D]"
    show={!!item} incomplete={!!reason} value={actualPercent(item)}
    caption={reason||undefined} badge={!reason ? item.net+" из "+item.decisions+" шт." : undefined}>
    {item && <div className="py-2.5">
      {[["Выкупили",item.sold],["Отказались при вручении",item.refused],["Вернули после покупки",item.returned]].map(([label,n])=>
        <div key={label} className="flex justify-between gap-2 py-1"><span>{label}</span><b>{n} шт.</b></div>)}
      <div className="mt-1 border-t pt-2 text-[#626879]">{actualFormula(item)}</div>
    </div>}
  </BreakdownTile>;
}

function Efficiency({actual,market,metric,scope,visible,ads,orders,onSelect,report,byCode}) {
  const [expanded,setExpanded]=useState(null);
  if(!visible.length)return null;
  const stats={
    profit:{value:tileMoney(metric.profitCents,true),amount:metric.profitCents,
      tip:"Начисления за вычетом себестоимости и налога"},
    roi:{value:metric.roi==null?"—":tenths.format(metric.roi)+" %",amount:metric.roi,
      tip:"Чистая прибыль / себестоимость с учётом возвратов"},
    margin:{value:metric.margin==null?"—":tenths.format(metric.margin)+" %",amount:metric.margin,
      tip:`Чистая прибыль / продажи и выкупы по цене до СПП за вычетом возвратов${metric.beforeSppCents>0?` (${money(metric.beforeSppCents)})`:""}`,
      caption:"От цены до СПП"},
    realization:{value:tileMoney(metric.realizationCents),
      quantity:metric.realizationUnits==null?"—":metric.realizationUnits.toLocaleString("ru-RU"),
      tip:"Продажи и выкупы маркетплейсом по цене продавца за вычетом возвратов",caption:"За вычетом возвратов"},
    adSpend:{value:money(ads.expenseCents),
      tip:"Расходы по статье «Реклама и продвижение» с учётом корректировок Ozon"},
    adRatio:{value:ads.ratio==null?"—":ads.ratio.toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})+" %",
      tip:ads.ratio==null?"Для расчёта нужны данные о рекламе и положительная реализация":
        "Расходы на рекламу и продвижение / реализация за тот же период × 100 %"},
    logistics:{value:tileMoney(metric.averageLogisticsCents),
      tip:"Расходы на логистику за период / количество проданных единиц за вычетом возвратов",caption:"На чистую продажу"},
    penalties:{value:tileMoney(metric.penaltyCents,true),amount:metric.penaltyCents,tip:"Штрафы с учётом корректировок Ozon"},
  };
  if(market!=="ozon") {
    stats.logistics.tip="Стоимость доставки до зачёта баллов / количество единиц в отчёте о доставке";
    stats.logistics.caption="На единицу доставки";
    if(market==="ym") {
      stats.realization.reason=metric.salesCoverage;
      stats.realization.tip="Отчёт ЯМ по реализации, продажи по цене до скидок Маркета за вычетом принятых возвратов.";
      stats.margin.caption="От реализации";
      stats.margin.tip="Предварительная прибыль / реализация ЯМ за вычетом возвратов";
      for(const id of ["profit","roi","margin"]) stats[id].reason=[metric.partialProfit?"Частично":"Предварительно",metric.profitCoverage].filter(Boolean).join(" · ");
    }
    if(market==="ym" && ads.expenseCents!=null) {
      stats.adSpend.reason="Только буст продаж";
      stats.adSpend.tip="Буст продаж по отчёту об услугах ЯМ до зачёта баллов. Другие виды рекламы не включены.";
    }
    if(market==="wb") {
      if(metric.partialProfit) for(const id of ["profit","roi","margin"]) stats[id].reason="Частично";
      if(metric.reportCoverage) for(const stat of Object.values(stats)) {
        stat.reason=[stat.reason,metric.reportCoverage].filter(Boolean).join(" · ");
      }
      stats.logistics.tip="Доставка и возвраты / количество единиц по логистике WB";
      stats.realization.tip="Розничная сумма продаж WB за вычетом возвратов";
      stats.margin.caption="От реализации";
      stats.margin.tip="Чистая прибыль / реализация WB за вычетом возвратов";
      stats.adSpend.tip="Продвижение WB по отчёту или расходы кампаний, если нет списания по карточке";
      stats.penalties.tip="Штрафы с учётом корректировок WB";
    }
    for(const [id,stat] of Object.entries(stats)) if(stat.value==="—") {
      stat.amount=null;
      stat.quantity=null;
      stat.caption=null;
      stat.reason=market==="ym" && ["adSpend","adRatio"].includes(id)?"Нет всех расходов по ИП":
        market==="ym" && id!=="logistics"?"Нет полного отчёта":"Недостаточно данных";
      if(market==="ym" && id!=="logistics") stat.tip=stat.reason;
    }
  }
  if(market==="ozon"){
    for(const id of ["profit","roi","margin"]){
      if(stats[id].value==="—")stats[id].reason="Недостаточно данных";
    }
    const base=metric.realizationBeforeSppCents;
    if(ads.ratio!=null){
      stats.adRatio.caption=`${compactMoney(ads.expenseCents)} / ${compactMoney(base)} × 100 % = ${stats.adRatio.value}`;
      stats.adRatio.tip="Расходы на рекламу делим на сумму продаж и выкупов маркетплейсом до СПП за вычетом возвратов.";
    }else{
      stats.adRatio.tip=ads.expenseCents==null?"Нет полных данных о расходах на рекламу за период.":
        base==null?"Нет полной суммы реализации до СПП за период.":
        "После вычета возвратов реализация до СПП равна нулю или отрицательна.";
    }
  }
  if(orders)stats.orders=orders;
  return <section className="mb-3 min-w-0"
    aria-label={"Эффективность "+scope+" за период"}>
    <dl className="grid grid-cols-2 gap-2 [&>:last-child:nth-child(odd)]:col-span-full">
      {visible.map(([id,label],index)=>{
        const detail={index,label,report,open:expanded===id,onToggle:()=>setExpanded(expanded===id?null:id)};
        if(id==="actualRedemption")return <ActualRedemptionTile key={id} {...detail} item={actual}/>;
        if(id==="tax")return <TaxTile key={id} {...detail}/>;
        if(id==="marketplaceBuyouts"||id==="returns")
          return <ProductBreakdownTile key={id} {...detail} refund={id==="returns"} byCode={byCode}/>;
        return <DashboardTile key={id} id={id} label={label} stat={stats[id]} onSelect={onSelect}/>;
      })}
    </dl>
  </section>;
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
        const details=amount==null?(part.reason??costIssues[part.costStatus]??"Себестоимость не найдена"):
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
    article.amount=article.amount==null || row.cents==null?null:article.amount+row.cents;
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

const accountPreview=4;

function AccountEntries({group}) {
  const [all,setAll]=useState(false);
  const {rows,title}=group;
  const visible=all?rows:rows.slice(0,accountPreview);
  const grouped=rows.some(row=>operationCount(row)>1);
  const hasRefs=rows.some(row=>row.ref);
  const hasPostings=rows.some(row=>row.posting);
  const label=grouped?rowCount:operationLabel;
  return <div className="ozon-account-entries mb-2 rounded-lg bg-white px-2.5">
    <table aria-label={title} className="w-full text-left tabular-nums">
      <thead className="text-[#626879]"><tr>
        <th>Дата</th><th>{hasRefs?"Начисление":"Источник"}</th>
        {hasPostings&&<th>Отправление</th>}<th className="text-right">Сумма</th>
      </tr></thead>
      <tbody>{visible.map(row=>{
        const info=[operationCount(row)>1&&operationLabel(row.count),row.sku&&"SKU "+row.sku,
          row.units&&row.units+" шт.",row.note].filter(Boolean).join(" · ");
        return <tr key={row.id} className="border-t border-[#E1E4EA]">
          <td className={subtle}><time dateTime={row.day} title={dateLabel(row.day)}>{shortDay(row.day)}</time></td>
          <td>
            {row.ref&&<span className="ozon-account-mobile">Начисление </span>}
            {row.ref||row.source||"—"}
            {info&&<div className={subtle}>{info}</div>}
          </td>
          {hasPostings&&<td><span className="ozon-account-mobile">Отправление </span>{row.posting||"—"}</td>}
          <td className={numbers+" "+tone(row.cents)}>{money(row.cents,true)}</td>
        </tr>;
      })}</tbody>
    </table>
    {rows.length>accountPreview&&<button type="button" aria-expanded={all} onClick={()=>setAll(!all)}
      className="w-full border-t border-[#E1E4EA] py-2.5 font-semibold text-[#626879] hover:text-[#1E2024]">
      {all?"Оставить первые "+label(accountPreview):"Показать ещё "+label(rows.length-accountPreview)}
    </button>}
  </div>;
}

function AccountGroups({rows}) {
  const [open,setOpen]=useState(null);
  const groups=useMemo(()=>accountGroups(rows),[rows]);
  return <ul aria-label="Операции кабинета по типам" className="mt-1 [container-type:inline-size]">
    {groups.map(group=>{
      const expanded=open===group.title;
      return <li key={group.title} className="border-t border-[#E1E4EA]">
        <button type="button" aria-expanded={expanded} onClick={()=>setOpen(expanded?null:group.title)}
          className="ozon-account-toggle group grid w-full items-center gap-x-2 gap-y-1 py-2.5 text-left font-semibold">
          <ChevronRight className={`text-[#626879] ${expanded?"rotate-90":""}`} size={14} aria-hidden="true"/>
          <span className="[overflow-wrap:anywhere] group-hover:underline">{group.title}</span>
          <span className="whitespace-nowrap rounded-md bg-white px-1.5 py-1 text-[11px] font-medium">{operationLabel(group.count)}</span>
          <span className={numbers+" "+tone(group.cents)}>
            {money(group.cents,true)}
            {group.partial&&group.cents!=null&&<span className="block text-[11px] font-medium">Частично</span>}
          </span>
        </button>
        {expanded&&<AccountEntries group={group}/>}
      </li>;
    })}
  </ul>;
}

function OperationBreakdown({rows,byCode,showScope,preview=false}) {
  const [limit,setLimit]=useState(25);
  return <div className={preview?"mt-1":"pb-2 pl-4 pr-2"}>
    <ul className="divide-y divide-[#E1E4EA] border-y border-[#E1E4EA]">
      {rows.slice(0,limit).map(row=>{
        const name=displayName(byCode.get(row.code)?.name,row.code);
        const details=[row.source,row.ref&&"Начисление "+row.ref,row.posting&&"Отправление "+row.posting,row.sku&&"SKU "+row.sku,row.units&&row.units+" шт.",row.note].filter(Boolean);
        return <li key={row.id} className="flex items-start justify-between gap-2 py-1.5">
          <div className="min-w-0 break-words">
            {preview&&<div className="font-semibold"><span className={subtle+" mr-2"}>{shortDay(row.day)}</span>
              {row.title}{operationCount(row)>1&&" · "+operationLabel(row.count)}</div>}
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

function Disclosure({title,amount,group=false,summary=false,amountHint,children}) {
  const [open,setOpen]=useState(summary);
  return <div className={summary?"border-t border-[#E1E4EA]":group?"rounded-lg":"border-t border-[#E1E4EA]"}>
    <button type="button" onClick={()=>setOpen(value=>!value)} aria-expanded={open}
      className={`${button} flex w-full items-center gap-2 text-left ${summary?"py-2.5 font-semibold hover:bg-[#F4F5F7]":group?"bg-[#F4F5F7] font-semibold hover:bg-[#EDF0F4]":"pl-5 hover:bg-[#F4F5F7]"}`}>
      <ChevronRight className={`shrink-0 text-[#626879] ${open?"rotate-90":""}`} size={14} aria-hidden="true"/>
      <span className="min-w-0 flex-1 break-words">{title}</span>
      <span title={amountHint} className={`${numbers} ${tone(amount)}`}>{money(amount,true)}</span>
    </button>
    {open&&(summary?<div className="space-y-1.5 pb-2">{children}</div>:children)}
  </div>;
}

function PeriodTile({title,amount,sales}) {
  const share=amount!=null && sales>0 ? tenths.format(Math.abs(amount)/sales*100)+"% от продаж" : null;
  return <span className="flex min-w-0 flex-col gap-1 rounded-[10px] bg-[#F4F5F7] px-3 py-2.5 group-hover:bg-[#EDF0F4]">
    <span className="text-sm font-semibold tracking-[-0.02em]">{title}</span>
    <span className={`break-words text-xl font-bold tracking-[-0.025em] tabular-nums ${tone(amount)}`}>
      {money(amount,true)}
    </span>
    {share&&<span className="text-xs" title="Доля от суммы «Продажи и возвраты»">{share}</span>}
  </span>;
}

const journalGrid="grid w-full gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]";

function Journal({market,partial,partialAccruals,missingDays,rows,cost,tax,filtered,byCode,tiles,visible}) {
  const [detail,setDetail]=useState(null);
  const panelId=useId();
  const active=visible.includes(detail)?tiles[detail]:null;
  const toggle=id=>setDetail(current=>current===id?null:id);
  const groups=useMemo(()=>groupOperations(rows),[rows]);
  const heading=market==="ym"&&!groups.has("sales")?"Услуги ЯМ":"Начисления "+marketNames[market];
  const incomplete=(market==="wb"?partialAccruals:partial) || rows.some(row=>row.cents==null);
  const known=rows.filter(row=>row.cents!=null);
  const showPartial=market!=="ozon" && incomplete && known.length>0;
  const subtotal=incomplete&&!showPartial?null:known.reduce((sum,row)=>sum+row.cents,0);
  const title=(filtered?heading+" по выборке":heading)+(showPartial?" · частично":"");
  const showInternal=!!(cost||tax);
  const partialInternal=market!=="ozon" && partial && cost?.amount!=null;
  const missingInternal=market==="ym" && !showInternal && !groups.has("sales");
  const internalTitle=partialInternal?"Внутренний учёт · частично":"Внутренний учёт";
  const internalAmount=missingInternal || (partial&&!partialInternal) || (cost?.amount==null&&!tax)
    ? null : (cost?.amount??0)+(tax?.amount??0);
  const sales=incomplete || missingDays ? null : groups.get("sales")?.reduce((sum,article)=>sum+article.amount,0);
  const hasDetails=rows.length>0 || showInternal || missingInternal;
  const breakdown=<>
    {rows.length>0&&<Disclosure summary title={title} amount={subtotal}>
      {categories.map(([id,label])=>{
        const articles=groups.get(id);
        if(!articles?.length)return null;
        const priced=articles.filter(article=>article.amount!=null);
        const partialGroup=market==="ym" && priced.length>0 && priced.length<articles.length;
        const amount=partialGroup||priced.length===articles.length?priced.reduce((sum,article)=>sum+article.amount,0):null;
        return <Disclosure key={id} title={label+(partialGroup?" · частично":"")} amount={amount} group>
          {articles.map(article=><Disclosure key={article.title} title={article.title} amount={article.amount}>
            <DailyBreakdown rows={article.rows} amountOf={operationAmount}
              renderEntries={rows=><OperationBreakdown rows={rows} byCode={byCode} showScope={!filtered}/>}/>
          </Disclosure>)}
        </Disclosure>;
      })}
    </Disclosure>}
    {showInternal&&<Disclosure summary title={internalTitle} amount={internalAmount}>
        {cost&&<Disclosure group title={costTitle} amount={cost.amount} amountHint="Сумма, учтённая в ЧП">
          <CostBreakdown parts={cost.parts} byCode={byCode}/>
        </Disclosure>}
        {tax&&<Disclosure group title={taxTitle} amount={tax.amount} amountHint="Налог, учтённый в ЧП">
          <DailyBreakdown rows={tax.parts} amountOf={operationAmount}
            renderEntries={rows=><OperationBreakdown rows={rows} byCode={byCode} showScope/>}/>
        </Disclosure>}
    </Disclosure>}
    {missingInternal&&<Disclosure summary title="Внутренний учёт" amount={null}>
      <p className={subtle+" pl-5"}>Для себестоимости и налога нужны подтверждённые продажи и возвраты ЯМ.</p>
    </Disclosure>}
  </>;
  const periodOpen=detail==="period"&&hasDetails;
  return <section className="min-w-0 mt-1 border-t border-[#E1E4EA] pt-3" aria-label="Журнал начислений">
    <h3 className="mb-2 pl-0.5 text-[15px] font-semibold tracking-[-0.02em]">Начисления</h3>
    {hasDetails&&<button type="button" className={journalGrid+" group rounded-lg text-left focus-visible:outline-[#477AB1]"}
      aria-expanded={periodOpen} aria-controls={panelId} onClick={()=>toggle("period")}>
      {rows.length>0&&<PeriodTile title={title} amount={subtotal} sales={sales}/>}
      {(showInternal||missingInternal)&&<PeriodTile title={internalTitle} amount={internalAmount} sales={sales}/>}
    </button>}
    {visible.length>0&&<dl className={journalGrid+" mt-2"}>
      {visible.map(id=><JournalTile key={id} id={id} tile={tiles[id]} filtered={filtered}
        expanded={detail===id} panelId={panelId} onToggle={()=>toggle(id)}/>)}
    </dl>}
    <div id={panelId} hidden={!periodOpen&&!active} className="mt-2">
      {periodOpen&&breakdown}
      {active&&<div className="rounded-[10px] bg-[#F4F5F7] px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{detail==="account"?"Операции кабинета без привязки к товару":"Операции к сверке"}</h3>
          <button type="button" className="rounded-lg p-1.5 hover:bg-white" aria-label="Свернуть детализацию" onClick={()=>setDetail(null)}><X size={15}/></button>
        </div>
        {active.partial&&<p className={subtle+" py-1"}>{active.cents==null?"Нет полных данных за период":"Сумма только по доступным данным за период"}</p>}
        {active.rows.length?(detail==="account"
          ?<AccountGroups rows={active.rows}/>
          :<OperationBreakdown key={detail} rows={active.rows} byCode={byCode} preview/>):
          !active.partial&&<p className={subtle+" py-1"}>{detail==="pending"?"Нет операций к сверке":"Нет операций кабинета за этот период"}</p>}
      </div>}
    </div>
    {!rows.length&&!showInternal&&<p className="py-2 text-[#626879]">{partial?"Нет подтверждённых операций за период":"За выбранный период операций нет"}</p>}
  </section>;
}

const marketNames={ozon:"Ozon",wb:"WB",ym:"ЯМ"};

export default function OzonFinanceJournal(props) {
  const [period,setPeriod]=useState(recentPeriod);
  const [market,setMarket]=useState(props.accountId?"ozon":"wb");
  return <MarketJournal key={market} {...props} {...{market,setMarket,period,setPeriod}}/>;
}

function MarketJournal({ozData,project,accountId,products,userId,market,setMarket,period,setPeriod}) {
  const ozon=market==="ozon";
  const dashboards=ozon?ozonDashboards:commonDashboards;
  const unavailable=ozon&&!accountId;
  const owner=market==="ym"?"ИП Москвин · FBY, FBS и Экспресс. Услуги до зачёта баллов. Общая реклама нескольких ИП исключена.":
    (project==="droprise"?"ИП Капитин":"ИП Чатова")+" · Комиссия уже учтена в перечислении WB. Налог предварительный.";
  const storageKey=userId==null?null:`${project}:${ozon?accountId:market}:${userId}:${market}Dashboards.v1`;
  const orderKey=storageKey&&storageKey+":order";
  const [hidden,setHidden]=useState(()=>readDashboardList(storageKey));
  const [order,setOrder]=useState(()=>{
    const saved=readDashboardList(orderKey);
    return [dashboards,journalOptions].flatMap(group=>dashboardOrder(group.map(([id])=>id),saved));
  });
  const orderedTiles=order.map(id=>[id,id==="orders"&&market==="ym"?"Заказы до скидки":
    id==="adRatio"&&ozon?"ДРР от реализации до СПП":dashboardLabels[id]]);
  function reorderDashboards(next,commit) {
    setOrder(next);
    if(commit&&orderKey) {
      try { localStorage.setItem(orderKey,JSON.stringify(next)); }
      catch { /* Порядок доступен до закрытия сводки. */ }
    }
  }
  const isVisible=id=>!hidden.includes(id);
  function toggleDashboard(id) {
    const next=isVisible(id)?[...hidden,id]:hidden.filter(value=>value!==id);
    setHidden(next);
    if(storageKey) {
      try { localStorage.setItem(storageKey,JSON.stringify(next)); }
      catch { /* При запрете записи выбор действует до закрытия сводки. */ }
    }
  }
  const [selected,setSelected]=useState([]);
  const [retry,setRetry]=useState(0);
  const [response,setResponse]=useState(null);
  const params=new URLSearchParams({project,...period,...(ozon?{}:{market})}).toString();
  const [chartIds,setChartIds]=useState(["profit"]);
  const [chartMoney,setChartMoney]=useState(true);
  const showStats=isVisible("statistics");
  const orderHistory=useOrderHistory(ozon&&accountId?params:null);
  const responseKey=`${accountId}:${params}:${retry}`;
  useEffect(()=>{
    if(unavailable)return;
    const controller=new AbortController();
    fetch(`/api/${ozon?"ozon-finance-journal":"market-summary"}?${params}`,{credentials:"same-origin",signal:controller.signal})
      .then(reply=>{if(!reply.ok)throw new Error();return reply.json();})
      .then(({report})=>{if(!controller.signal.aborted)setResponse({key:responseKey,report});})
      .catch(()=>{if(!controller.signal.aborted)setResponse({key:responseKey,error:true});});
    return ()=>controller.abort();
  },[params,responseKey,ozon,unavailable]);
  const current=unavailable?{}:response?.key===responseKey?response:null;
  const rawReport=current?.report&&(ozon?String(current.report.accountId)===String(accountId):
    current.report.market===market&&current.report.project===project&&current.report.from===period.from&&current.report.to===period.to)?current.report:null;
  const history=ozon&&response?.report&&String(response.report.accountId)===String(accountId)?response.report:null;
  const codes=useMemo(()=>new Set(selected),[selected]);
  const actualReport=useActualRedemption(project,period.from,period.to,ozon&&!unavailable&&isVisible("actualRedemption"),retry);
  const actual=useMemo(()=>!actualReport?null:codes.size?summarizeRedemption(actualReport.days,codes):actualReport.total,[actualReport,codes]);
  const selectionKey=JSON.stringify([...codes]);
  // Общие операции по-прежнему относятся ко всему кабинету, даже при выборе артикула.
  const fullReport=useMemo(()=>ozon?rawReport:marketSummary(rawReport),[rawReport,ozon]);
  const tiles=useMemo(()=>fullReport&&journalTiles(market,rawReport,fullReport.rows),[market,rawReport,fullReport]);
  const report=useMemo(()=>!codes.size?fullReport:ozon?filterOzonJournal(rawReport,codes):marketSummary(rawReport,codes),[fullReport,rawReport,codes,ozon]);
  const stats=useMemo(()=>!report?null:report.stats??
    ozonOrderStats(rawReport,orderHistory.days,{codes,ozData}),[report,rawReport,orderHistory.days,codes,ozData]);
  const metric=report?.metrics.all;
  const ads=useMemo(()=>report?.ads??advertisingMetrics(report),[report]);
  const byCode=useMemo(()=>{
    const byCode=new Map((rawReport?.products??[]).map(row=>[row.code,row]));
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
  },[products,rawReport]);
  const choices=useMemo(()=>{
    if(!rawReport)return [];
    const list=new Set(rawReport.products.map(row=>row.code));
    for(const snapshot of Object.values(orderHistory.days??{})) {
      if(snapshot.accountId!==String(accountId))continue;
      for(const offer of Object.keys(snapshot.items??{}))list.add(offer);
    }
    for(const code of selected)list.add(code);
    return [...list].sort((a,b)=>a.localeCompare(b,"ru",{numeric:true})).map(code=>{
      const row=byCode.get(code);
      return {code,name:displayName(row?.name,code),image:row?.image};
    });
  },[rawReport,orderHistory.days,accountId,selected,byCode]);
  const {cost,tax}=useMemo(()=>{
    if(!report||!metric)return {};
    const costs=report.costParts;
    const taxes=report.taxParts??[];
    return {
      cost:costs.length?{parts:costs,amount:costs.some(row=>row.included)?-metric.costCents:null}:null,
      tax:taxes.length?{parts:taxes,amount:taxes.reduce((sum,row)=>sum+row.cents,0)}:null,
    };
  },[report,metric]);
  return <div className="rounded-2xl bg-white text-sm text-[#1E2024]">
    <header className="relative flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3 sm:px-4 xl:flex-nowrap lg:py-3.5">
      <div className="flex items-center gap-3 whitespace-nowrap">
        <h2 aria-label="Сводка начислений" className="text-sm font-semibold tracking-[-0.03em]">СВОДКА</h2>
        <p className="text-xs font-semibold text-[#626879]">{project==="droprise"?"Дропрайс":"Мелори"}</p>
      </div>
      <div className="order-last flex w-full min-w-0 flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[#626879] xl:order-none xl:w-auto xl:flex-nowrap">
        <div role="group" aria-label="Маркетплейс" className="flex shrink-0 rounded-[10px] bg-[#F5F6F8]">
          {Object.entries(marketNames).filter(([id])=>id!=="ym"||project==="droprise").map(([id,label])=>
            <button type="button" key={id} onClick={()=>setMarket(id)} aria-pressed={market===id}
              className={"h-8 rounded-[10px] px-3 focus-visible:outline-[#477AB1] "+(market===id?"bg-[#1E2023] text-white":"hover:text-[#1E2023]")}>
              {label}
            </button>)}
        </div>
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-[#DFE3EB] lg:block"/>
        <OzonJournalPeriod period={period} today={historyDay()} first={history?.first} latest={history?.latest} onChange={setPeriod}/>
        <OzonProductFilter products={choices} selected={selected} onApply={setSelected}
          loading={!current||(ozon&&!orderHistory.days&&!orderHistory.error)}/>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {ozon&&report&&<JournalWarnings key={selectionKey} report={report} metric={metric} itemsOnly={codes.size>0}/>}
        <DashboardMenu toolbar options={orderedTiles} groupStart={dashboards.length} groupLabel="Начисления" fixedOptions={fixedOptions} onReorder={reorderDashboards}
          isVisible={isVisible} onToggle={toggleDashboard} hint="Перетаскивайте строки внутри каждого блока"/>
      </div>
    </header>
    {!current&&<p role="status" className="p-4 text-[#626879]">Загружаем начисления…</p>}
    {current?.error&&<div className="p-4" role="alert">Не удалось загрузить начисления.
      <button type="button" className={`${button} ml-1 text-[#275D9C]`} onClick={()=>setRetry(n=>n+1)}>Повторить</button></div>}
    {current&&!current.error&&!report&&<p className="p-4 text-[#626879]">Начисления для этого кабинета пока недоступны</p>}
    {report&&<div className="min-w-0 px-3 pb-4 pt-1 sm:px-4">
      <div className={showStats?"grid min-w-0 items-start gap-4 md:grid-cols-[minmax(0,1.04fr)_minmax(0,1fr)]":"min-w-0"}>
        <div className="min-w-0">
          <Efficiency actual={actual} key={"tiles:"+responseKey+":"+selectionKey} market={market} report={report} byCode={byCode}
            visible={orderedTiles.slice(0,dashboards.length).filter(([id])=>isVisible(id)&&(id!=="orders"||stats))}
            orders={stats&&orderTile(stats,orderHistory,market)} onSelect={showStats?id=>setChartIds([id]):null} metric={metric} ads={ads}
            scope={codes.size===1?`товара ${selected[0]}`:codes.size?"выбранных товаров":"кабинета"}/>
          {!ozon&&<p className={subtle+" mb-2"}>{[owner,...report.notices].join(" ")}</p>}
          <Journal market={market} partial={report.partial} partialAccruals={report.partialAccruals} missingDays={report.missingDays?.length} key={responseKey+":"+selectionKey} rows={report.rows} cost={cost} tax={tax} filtered={codes.size>0}
            byCode={byCode} tiles={tiles} visible={order.slice(dashboards.length).filter(isVisible)}/>
        </div>
        {showStats&&<OzonOrderStats key={responseKey+":"+selectionKey} report={report} history={orderHistory}
          market={market} stats={stats} chartIds={chartIds} setChartIds={setChartIds} money={chartMoney} setMoney={setChartMoney} codes={codes} byCode={byCode}/>}
      </div>
    </div>}
  </div>;
}
