import {loadMarketSummary} from './market-summary.mjs';
import {loadTaxSettings} from './tax-settings.mjs';
import {ymCharges,serviceTitles} from '../src/lib/marketSummary.js';

const groups = {fees:'commission', services:'other', ads:'advertising'};
export function ymAccrualDay(data,taxSettings) {
  const notices=[];
  const items=Object.create(null);
  if (!data.realization) notices.push('Нет реализации по всем трём магазинам');
  if (!data.services || data.unassigned) notices.push('Нет полного распределения услуг');
  if (!data.logistics || data.logisticsIssues) notices.push('Логистика не сверена');
  const codes=new Set([data.realization,data.items,data.services,data.logistics].flatMap(x=>Object.keys(x??{})));
  const mismatches=[];
  for (const code of codes) {
    const sale=data.realization?.[code];
    const delivered=data.items?.[code]?.sales??0;
    const mismatch=!!data.items && !!data.realization && delivered!==(sale?.sold??0);
    if (mismatch) mismatches.push(code);
    const lines={};
    let amountCents=0,invalid=false;
    const add=(group,title,cents)=>{
      if (!title || !group || !Number.isSafeInteger(cents)) {invalid=true;return;}
      if (!cents) return;
      (lines[group]??={})[title]=cents;
      amountCents+=cents;
    };
    if (sale) {
      add('realization','Продажи',sale.soldCents);
      add('realization','Возвраты',-sale.returnedCents);
    }
    for (const [file,cents] of Object.entries(data.services?.[code]??{})) {
      const [group,title]=ymCharges[file]??[];
      add(groups[group],title,-cents);
    }
    for (const [file,value] of Object.entries(data.logistics?.[code]?.services??{}))
      add('logistics',serviceTitles[file],-value.grossCents);
    if (!sale && !Object.keys(lines).length && !mismatch && !invalid) continue;
    const reason=notices[0] || (mismatch?'Доставки и реализация ЯМ расходятся':invalid?'Неизвестная услуга ЯМ':null);
    const cost=sale?sale.profit?.costCents:0;
    const tax=sale?sale.tax?.totalCents:0;
    const ready=!reason && Number.isSafeInteger(cost) && Number.isSafeInteger(tax);
    const total=ready?amountCents-cost-tax:null;
    items[code]={
      lines, amountCents:reason?null:amountCents, incomplete:!!reason, reason,
      delivered, sold:sale?.sold??0, returns:sale?.returned??0,
      sales:!mismatch && sale?.sold?{units:sale.sold,cents:sale.soldCents}:null,
      tax:mismatch?null:sale?.tax??null, accrualsEstimated:true,
      profit:ready?{...sale?.profit,costCents:cost,taxCents:tax,totalCents:total,
        roi:cost>0?total/cost:null,approximate:true}
        :{unavailable:reason||sale?.profit?.unavailable||'Нет себестоимости или налога'}
    };
  }
  return {marketplace:'ym',items,mismatches,notices,taxSettings,taxEstimated:true,
    preliminary:true,incomplete:!!notices.length,unavailable:data.realization?null:notices[0],
    account:data.serviceAccount??{}};
}

export async function loadYmAccruals(pool,from,to) {
  const raw=await loadMarketSummary(pool,'droprise','ym',from,to);
  const days={},taxes=new Map();
  for (const [day,data] of Object.entries(raw.days)) {
    const month=day.slice(0,7);
    if (!taxes.has(month)) taxes.set(month,(await loadTaxSettings(pool,month)).moskvin);
    days[day]=ymAccrualDay(data,taxes.get(month));
  }
  return {days,codes:raw.products.map(p=>p.code)};
}
