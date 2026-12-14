import {addOrderedProduct,orderStats} from "./ozonOrderStats.js";

const serviceTitles = {
  "delivery.json":"Доставка покупателю",
  "express_delivery.json":"Экспресс-доставка",
  "crossregional_delivery.json":"Межрегиональная доставка",
};
const categories = {realization:"sales",logistics:"logistics",advertising:"ads"};
const ratio = (value,base) => value!=null && base>0 ? value/base*100 : null;
const add = (a,b) => a!=null && Number.isSafeInteger(b) ? a+b : null;

function dailyStats(raw,selected) {
  const products = new Map(), days = [];
  const wb = raw.market==="wb";
  for (const [day,data] of Object.entries(raw.days)) {
    let orders = data.orders ? 0 : null, ordersCents = orders;
    let sales = data.items ? 0 : null, salesCents = wb ? sales : null;
    for (const [code,item] of Object.entries(data.orders??{})) {
      if (!selected(code) || !item.units) continue;
      orders = add(orders,item.units);
      ordersCents = add(ordersCents,item.cents);
      addOrderedProduct(products,code,item.units,item.cents);
    }
    for (const [code,item] of Object.entries(data.items??{})) {
      if (!selected(code)) continue;
      if (!wb) sales = add(sales,item.sales);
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
  const rows=[],costParts=[],taxParts=[],notices=new Set();
  let realization=0,units=0,cost=0,profit=0,penalties=0,spend=0,freight=0,deliveries=0;
  let covered=0,coveredRealization=0,missing=0,missingAds=false,missingLogistics=false,unresolved=0;
  function line(day,code,category,title,cents,source,scope="item",note) {
    if (!cents && !(scope==="pending" && cents===null)) return;
    rows.push({id:rows.length,day,code,category,title,cents,source,scope,note});
  }
  function wbLines(day,code,item,scope,note) {
    for (const [group,lines] of Object.entries(item.lines)) {
      for (const [title,cents] of Object.entries(lines)) {
        const category = categories[group] ?? (["Хранение","Приёмка и обработка товара"].includes(title)?"services":"other");
        const estimate = group==="advertising" && item.advertisingEstimated;
        const pending = scope==="pending" || (scope==="account" && group==="advertising");
        line(day,code,category,title,cents,estimate?"Кампании WB":"Финансовый отчёт WB",
          pending?"pending":scope,pending?(note??"Не распределено по товарам, вне ЧП"):note);
        if (pending && group==="advertising") continue;
        if (scope==="account" && !item.incomplete) profit+=cents;
        if (title==="Штрафы") penalties+=cents;
        if (group==="advertising") spend-=cents;
        if (group==="logistics") freight-=cents;
      }
    }
  }
  for (const [day,data] of Object.entries(raw.days)) {
    if (!data.items) missing++;
    if (!wb) {
      if (!data.logistics || data.logisticsIssues) missingLogistics=true;
      if (data.deliveryIssues) notices.add("Часть возвратов без даты доставки. Показаны подтверждённые выкупы.");
      for (const [code,item] of Object.entries(data.items??{})) {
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
      if (item.costUnits) costParts.push({
        day,code,id:day+":"+code,units:item.costUnits,cents:item.costUnits,included,
        sourceDay:p?.cost?.day,unitCost:p?.cost?.unit,costCents:p?.costCents,approximate:p?.approximate,
        substituted:!!p?.cost && p.cost.day!==day,reason:p?.unavailable,
      });
      if (p?.taxCents) taxParts.push({day,code,id:day+":"+code,cents:-p.taxCents,source:"Расчёт налога WB"});
    }
  }
  const length=Object.keys(raw.days).length;
  if (missing) notices.add((wb?"Отчёты WB":"Заказы ЯМ")+" за "+(length-missing)+" из "+length+" дн.");
  if (missingAds) notices.add("Расходы на рекламу подтверждены не за все дни.");
  if (missingLogistics) notices.add("Данные о доставке ЯМ неполные.");
  const pending=rows.some(row=>row.scope==="pending") || (!codes.size && Object.values(raw.days).some(d=>d.accountMissing || d.account?.incomplete));
  const partialProfit=wb && !!(pending || unresolved);
  if (partialProfit) notices.add("ЧП, ROI и маржинальность только по проверенной части. Операции без привязки или расчёта — в «К сверке».");
  const available=wb && !missing && length>0;
  const profitCents=available && !missingAds && (!partialProfit || covered>0) ? profit : null;
  const expenseCents=available && !missingAds && !rows.some(r=>r.category==="ads" && r.scope==="pending") ? spend : null;
  const metric={
    profitCents,partialProfit,roi:ratio(profitCents,cost),margin:ratio(profitCents,coveredRealization),
    realizationCents:available?realization:null,realizationUnits:available?units:null,costCents:cost,
    averageLogisticsCents:deliveries>0 && (wb?available:!missingLogistics) ? Math.round(freight/deliveries) : null,
    penaltyCents:available?penalties:null,
  };
  return {rows,costParts,taxParts,metrics:{all:metric},ads:{expenseCents,ratio:ratio(expenseCents,realization)},
    stats:dailyStats(raw,selected),notices:[...notices],partial:!available||!!missingAds||partialProfit};
}
