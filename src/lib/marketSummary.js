import {addOrderedProduct,orderStats} from "./ozonOrderStats.js";

export const serviceTitles = {
  "delivery.json":"Доставка покупателю",
  "express_delivery.json":"Экспресс-доставка",
  "crossregional_delivery.json":"Межрегиональная доставка",
};
const categories = {realization:"sales",logistics:"logistics",advertising:"ads"};
export const ymCharges = {
  "placement.json":["fees","Размещение товаров"],
  "payment_accepting.json":["fees","Приём платежей"],
  "payment_transfer.json":["fees","Перевод платежей"],
  "order_processing.json":["services","Обработка заказов"],
  "storage_of_returns.json":["services","Хранение возвратов и невыкупов"],
  "boost.json":["ads","Буст продаж"],
};
const ratio = (value,base) => value!=null && base>0 ? value/base*100 : null;
const add = (a,b) => a!=null && Number.isSafeInteger(b) ? a+b : null;

function dailyStats(raw,selected) {
  const products = new Map(), days = [];
  const wb = raw.market==="wb";
  for (const [day,data] of Object.entries(raw.days)) {
    let orders = data.orders ? 0 : null, ordersCents = orders;
    let sales = data.items ? 0 : null, salesCents = sales;
    for (const [code,item] of Object.entries(data.orders??{})) {
      if (!selected(code) || !item.units) continue;
      orders = add(orders,item.units);
      ordersCents = add(ordersCents,item.cents);
      addOrderedProduct(products,code,item.units,item.cents,day);
    }
    for (const [code,item] of Object.entries(data.items??{})) {
      if (!selected(code)) continue;
      if (!wb) {
        sales = add(sales,item.sales);
        salesCents = add(salesCents,item.sales===0 ? 0 : item.salesCents);
      }
      else if (item.sales!==undefined) {
        sales = add(sales,item.sales?.units);
        salesCents = add(salesCents,item.sales?.cents);
      }
    }
    if (wb) for (const item of data.pending??[]) {
      if (!selected("WB "+item.nm) || !item.sales) continue;
      sales = add(sales,item.salesIncomplete?null:item.sales.units);
      salesCents = add(salesCents,item.salesIncomplete?null:item.sales.cents);
    }
    days.push({day,orders,ordersCents,sales,salesCents});
  }
  return orderStats(days,products);
}

export function marketSummary(raw,codes=new Set()) {
  if (!raw) return null;
  const selected = code=>!codes.size || codes.has(code);
  const wb = raw.market==="wb";
  const serviceDays=wb?0:Object.values(raw.days).filter(data=>data.services).length;
  const salesDays=wb?0:Object.values(raw.days).filter(data=>data.realization).length;
  const profitDays=new Set(),excluded=new Map();
  if (!wb) for (const [day,data] of Object.entries(raw.days)) {
    if (!data.realization || !data.services || !data.logistics || data.logisticsIssues || (codes.size && data.unassigned)) continue;
    profitDays.add(day);
    for (const [code,item] of Object.entries(data.realization)) {
      if (selected(code) && !Number.isSafeInteger(item.profit?.totalCents)) {
        excluded.set(code,item.profit?.unavailable??"Нет расчёта по товару");
      }
    }
  }
  // Набор исключённых артикулов ЯМ один и тот же для всего периода и отдельных дней.
  const context={wb,codes,selected,excluded};
  const report=summarize(raw.days,context,profitDays,serviceDays,salesDays);
  const dailyMetrics={};
  for (const [day,data] of Object.entries(raw.days)) {
    const daily=summarize({[day]:data},context,new Set(profitDays.has(day)?[day]:[]),
      Number(!!data.services),Number(!!data.realization),report.metrics.all.profitCents!=null);
    dailyMetrics[day]={...daily.metrics.all,ads:daily.ads};
  }
  return {...report,dailyMetrics,stats:dailyStats(raw,selected)};
}

function summarize(days,{wb,codes,selected,excluded},profitDays,serviceDays,salesDays,periodHasProfit=false) {
  const rows=[],costParts=[],taxParts=[],notices=new Set();
  let realization=0,units=0,cost=0,profit=0,penalties=0,spend=0,freight=0,deliveries=0;
  let covered=0,coveredRealization=0,missing=0,missingAds=false,missingLogistics=false,unresolved=0;
  function line(day,code,category,title,cents,source,scope="item",note) {
    if (!cents && !(scope==="pending" && cents===null)) return;
    if (excluded.has(code)) {
      scope="pending";
      note=excluded.get(code);
    }
    rows.push({id:rows.length,day,code,category,title,cents,source,scope,note});
  }
  function ymLines(day,code,lines) {
    for (const [file,cents] of Object.entries(lines??{})) {
      if (!Object.hasOwn(ymCharges,file) || !Number.isSafeInteger(cents)) continue;
      const [category,title]=ymCharges[file];
      line(day,code,category,title,-cents,"ЯМ · по дате услуги, до зачёта баллов",code?"item":"account");
      if (category==="ads") spend+=cents;
    }
  }
  function internal(day,code,item,p,included,market) {
    if (item.costUnits) costParts.push({
      day,code,id:day+":"+code,units:item.costUnits,cents:item.costUnits,included,
      sourceDay:p?.cost?.day,unitCost:p?.cost?.unit,costCents:p?.costCents,approximate:p?.approximate,
      substituted:!!p?.cost && p.cost.day!==day,reason:p?.unavailable,
    });
    if (p?.taxCents) taxParts.push({day,code,id:day+":"+code,cents:-p.taxCents,source:"Расчёт налога "+market});
  }
  function wbLines(day,code,item,scope,note) {
    for (const [group,lines] of Object.entries(item.lines)) {
      for (const [title,cents] of Object.entries(lines)) {
        const category = categories[group] ?? (["Хранение","Приёмка и обработка товара"].includes(title)?"services":"other");
        // Расход кампании участвует в ДРР и уже учтён в расчёте ЧП товара.
        // В журнал перечислений попадают только операции финансового отчёта.
        if (group==="advertising" && item.advertisingEstimated) {
          spend-=cents;
          if (scope==="pending") unresolved++;
          continue;
        }
        const pending = scope==="pending" || (scope==="account" && group==="advertising");
        line(day,code,category,title,cents,"Финансовый отчёт WB",
          pending?"pending":scope,pending?(note??"Не распределено по товарам, вне ЧП"):note);
        if (pending && group==="advertising") continue;
        if (scope==="account" && !item.incomplete) profit+=cents;
        if (title==="Штрафы") penalties+=cents;
        if (group==="advertising") spend-=cents;
        if (group==="logistics") freight-=cents;
      }
    }
  }
  for (const [day,data] of Object.entries(days)) {
    if (!data.items) missing++;
    if (!wb) {
      if (!data.logistics || data.logisticsIssues) missingLogistics=true;
      if (data.deliveryIssues) notices.add("Часть возвратов без даты доставки. Показаны подтверждённые выкупы.");
      for (const [code,item] of Object.entries(data.realization??{})) {
        if (!selected(code)) continue;
        const p=item.profit;
        const included=profitDays.has(day) && !excluded.has(code);
        const scope=p?.unavailable?"pending":"item";
        line(day,code,"sales","Продажи",item.soldCents,"ЯМ · по дате доставки",scope,p?.unavailable);
        line(day,code,"sales","Возвраты",-item.returnedCents,"ЯМ · по дате приёмки возврата",scope,p?.unavailable);
        realization+=item.amountCents;
        units+=item.costUnits;
        if (included) {
          covered++;
          coveredRealization+=item.amountCents;
          cost+=p.costCents;
          profit+=p.totalCents;
        }
        if (profitDays.has(day)) internal(day,code,item,included?p:{unavailable:excluded.get(code)},included,"ЯМ");
      }
      // Не смешиваем размещение по дате услуги и FEE по дате заказа,
      // даже если финансовый отчёт получен только за часть периода.
      if (serviceDays) {
        if (!codes.size) ymLines(day,null,data.serviceAccount);
        if (data.unassigned) notices.add("Часть услуг ЯМ без артикула учтена только по кабинету.");
        for (const [code,lines] of Object.entries(data.services??{})) {
          if (selected(code)) ymLines(day,code,lines);
        }
      } else for (const [code,item] of Object.entries(data.items??{})) {
        if (!selected(code)) continue;
        if (item.financeUnallocated) {
          notices.add("Часть комиссий по многотоварным заказам не распределена.");
          line(day,code,"fees","Комиссии к сверке",null,"ЯМ · в заказе несколько товаров","pending");
        }
        line(day,code,"fees","Размещение по заказам",-item.feeCents,"ЯМ · по дате заказа");
      }
      for (const [code,item] of Object.entries(data.logistics??{})) {
        if (!selected(code)) continue;
        deliveries+=item.logisticsUnits;
        for (const [name,service] of Object.entries(item.services)) {
          freight+=service.grossCents;
          line(day,code,"logistics",serviceTitles[name]??"Доставка",-service.grossCents,"ЯМ · по дате услуги, до зачёта баллов");
        }
      }
      continue;
    }
    if (!data.items) continue;
    if (data.adsMissing) missingAds=true;
    if (!codes.size) {
      if (data.accountMissing) notices.add("Есть списания кабинета без детализации. Они пока вне ЧП.");
      if (data.account) wbLines(day,null,data.account,data.account.incomplete?"pending":"account");
    }
    for (const item of data.pending??[]) {
      const code="WB "+item.nm;
      if (!selected(code)) continue;
      wbLines(day,code,item,"pending","Нет однозначной привязки, вне ЧП");
      realization+=item.realizationCents??0;
      units=add(units,item.salesIncomplete?null:(item.sales?.units??0)-(item.returns??0));
      deliveries+=item.logisticsUnits??0;
    }
    for (const [code,item] of Object.entries(data.items)) {
      if (!selected(code)) continue;
      const p=item.profit;
      const included=Number.isSafeInteger(p?.totalCents);
      if (!included && !Object.values(item.lines).some(group=>Object.values(group).some(Boolean))) {
        line(day,code,"other","Операции к сверке",null,"Финансовый отчёт WB","pending",p?.unavailable);
      }
      wbLines(day,code,item,included?"item":"pending",p?.unavailable);
      if (!included) unresolved++;
      else {
        covered++;
        coveredRealization+=item.realizationCents;
        profit+=p.totalCents;
        cost+=p.costCents;
      }
      realization+=item.realizationCents;
      units=add(units,item.costUnits);
      deliveries+=item.logisticsUnits??0;
      internal(day,code,item,p,included,"WB");
    }
  }
  const length=Object.keys(days).length;
  if (!wb && serviceDays<length) notices.add(serviceDays?"Услуги ЯМ за "+serviceDays+" из "+length+" дн.":"Размещение показано по дате заказа. Отчёт об услугах ещё не загружен.");
  if (missing) notices.add((wb?"Отчёты WB":"Заказы ЯМ")+" за "+(length-missing)+" из "+length+" дн.");
  if (missingAds) notices.add("Расходы на рекламу подтверждены не за все дни.");
  if (missingLogistics) notices.add("Данные о доставке ЯМ неполные.");
  const pending=rows.some(row=>row.scope==="pending") || (!codes.size && Object.values(days).some(d=>d.accountMissing || d.account?.incomplete));
  const partialProfit=wb ? !!(pending || unresolved) : excluded.size>0;
  const partialAccruals=wb && (!length || missing>0 || Object.values(days).some(day=>
    day.accountMissing || day.account?.incomplete || day.pending?.some(item=>item.incomplete) ||
    Object.values(day.items??{}).some(item=>item.incomplete)));
  if (partialProfit) notices.add("ЧП, ROI и маржинальность только по проверенной части. Операции без привязки или расчёта — в «К сверке».");
  const available=wb && length>missing;
  const reportCoverage=available && missing ? (length-missing)+" из "+length+" дн." : null;
  const ymSales=!wb && salesDays>0;
  const ymProfit=ymSales && (covered>0 || (periodHasProfit && profitDays.size>0));
  if (ymSales && salesDays<length) notices.add("Реализация ЯМ за "+salesDays+" из "+length+" дн.");
  if (!wb && !salesDays) notices.add("Ожидаем отчёты о реализации по трём магазинам ЯМ.");
  if (ymProfit) {
    profit+=rows.reduce((sum,row)=>row.category==="sales" || row.scope==="pending" || !profitDays.has(row.day)?sum:sum+row.cents,0);
    if (profitDays.size<length) notices.add("ЧП ЯМ за "+profitDays.size+" из "+length+" дн. с данными о реализации и услугах.");
    notices.add("ЧП, ROI и маржа предварительные. Учтены продажи за вычетом возвратов, доступные услуги, себестоимость и расчётный налог.");
  }
  const profitCents=ymProfit || (available && !missingAds && (!partialProfit || covered>0)) ? profit : null;
  const hasBoost=!wb && rows.some(r=>r.category==="ads");
  const expenseCents=hasBoost || (available && !missingAds && !rows.some(r=>r.category==="ads" && r.scope==="pending")) ? spend : null;
  if (hasBoost) notices.add("В рекламе учтён только буст продаж по магазинам Москвина. Общие расходы нескольких ИП исключены.");
  const metric={
    profitCents,partialProfit,reportCoverage,roi:ratio(profitCents,cost),margin:ratio(profitCents,coveredRealization),
    realizationCents:available||ymSales?realization:null,realizationUnits:available||ymSales?units:null,costCents:cost,
    salesCoverage:ymSales && salesDays<length ? salesDays+" из "+length+" дн." : null,
    profitCoverage:ymProfit && profitDays.size<length ? profitDays.size+" из "+length+" дн." : null,
    averageLogisticsCents:deliveries>0 && (wb?available:!missingLogistics) ? Math.round(freight/deliveries) : null,
    penaltyCents:available?penalties:null,
  };
  return {rows,costParts,taxParts,metrics:{all:metric},ads:{expenseCents,ratio:wb?ratio(expenseCents,realization):null},
    notices:[...notices],partialAccruals,partial:!available||missing>0||missingAds||partialProfit||partialAccruals};
}
