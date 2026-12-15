import {advertisingMetrics} from "./ozonJournalAds.js";

export const chartMetrics=[
  {id:"profit",label:"Чистая прибыль",color:"#12846B"},
  {id:"adRatio",label:"ДРР",color:"#DF781E",percent:true},
  {id:"orders",label:"Заказы",color:"#166BD3",order:true},
  {id:"sales",label:"Выкупы",color:"#54ABE7",order:true},
  {id:"realization",label:"Реализация",color:"#4958BE"},
  {id:"roi",label:"ROI",color:"#13859C",percent:true},
  {id:"margin",label:"Маржинальность",color:"#B24893",percent:true},
  {id:"adSpend",label:"Реклама",color:"#B48609"},
  {id:"logistics",label:"Средняя логистика",color:"#794EC0"},
  {id:"penalties",label:"Штрафы",color:"#AA4238"},
];

export function chartDays(report,stats,market) {
  const adRows=new Map();
  if(market==="ozon") for(const row of report.rows) {
    if(!adRows.has(row.day))adRows.set(row.day,[]);
    adRows.get(row.day).push(row);
  }
  return stats.days.map(row=>{
    const {day}=row;
    const metric=report.dailyMetrics?.[day];
    if(!metric)return row;
    const ads=metric.ads??advertisingMetrics({from:day,to:day,rows:adRows.get(day)??[]},metric.realizationBeforeSppCents);
    return {...row,profit:metric.profitCents,realization:metric.realizationCents,
      roi:metric.roi,margin:metric.margin,logistics:metric.averageLogisticsCents,penalties:metric.penaltyCents,
      adSpend:ads.expenseCents,adRatio:ads.ratio,
      estimated:market==="ym"||metric.partial||metric.approximate||metric.partialProfit};
  });
}

export function orderBasis(stats,market) {
  return market==="ozon" && stats.orders.cancelledUnits!=null
    ? "Заказы с учётом отмен по дате принятия в обработку Ozon (МСК)"
    : "Заказы без отмен";
}

export function orderTile(stats,history,market) {
  const {count,units,cents,pricedDays}=stats.orders;
  const length=stats.days.length;
  const loading=market==="ozon"&&!history.days&&!history.error;
  const amount=pricedDays===count?cents:null;
  const cancelled=stats.orders.cancelledUnits;
  const breakdown=market==="ozon" && cancelled!=null && units!=null
    ? "Из них отменено "+cancelled.toLocaleString("ru-RU")+" шт. · Без отмен "+(units-cancelled).toLocaleString("ru-RU")+" шт."
    : orderBasis(stats,market)+" за выбранный период "+(market==="ym"?"до скидки Маркета":"до СПП");
  return {
    value:loading?"…":amount==null?"—":(amount/100).toLocaleString("ru-RU")+" ₽",
    quantity:units?.toLocaleString("ru-RU"),
    reason:loading?null:history.error?"Ошибка загрузки":!count?"Нет данных":
      pricedDays<count?"Неполная сумма":count<length?count+" из "+length+" дн.":null,
    tip:breakdown+(count<length||pricedDays<count?" Количество за "+count+" из "+length+" дн., сумма за "+pricedDays+" дн.":""),
  };
}

// В одной шкале только однородные величины. Пропуски не участвуют в расчёте границ.
export function chartScale(days,series,top,bottom) {
  const values=days.flatMap(day=>series.map(item=>day[item.field])).filter(Number.isFinite);
  const low=Math.min(0,...values),high=Math.max(0,...values);
  const raw=Math.max(1,(high-low)/5);
  const power=10**Math.floor(Math.log10(raw));
  const step=Math.ceil(raw/power)*power;
  const first=Math.floor(low/step),last=Math.max(first+1,Math.ceil(high/step));
  return {ticks:Array.from({length:last-first+1},(_,i)=>(i+first)*step),
    y:v=>bottom-(bottom-top)*(v/step-first)/(last-first)};
}
