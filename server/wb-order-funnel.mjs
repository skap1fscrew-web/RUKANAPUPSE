import {historyDay} from './history-policy.mjs';

const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const period=day=>({start:day,end:day});

// Два однодневных периода в одном ответе. orderCount включает все заказы
// из воронки, cancelCount относится к этой же когорте и не вычитается.
export async function collectOrderFunnel(day,request,wait) {
  const previous=shift(day,-1);
  const days={[day]:{},[previous]:{}};
  for(let offset=0;offset<100000;offset+=1000) {
    if(offset) await wait(21000);
    const data=await request({selectedPeriod:period(day),pastPeriod:period(previous),
      skipDeletedNm:false,nmIds:[],limit:1000,offset,orderBy:{field:'openCard',mode:'desc'}});
    const rows=data?.data?.products;
    if(!Array.isArray(rows)||(!offset&&!rows.length))throw Error('WB_FUNNEL_RESPONSE');
    for(const row of rows) {
      const nm=String(row.product?.nmId);
      for(const [date,stat] of [[day,row.statistic?.selected],[previous,row.statistic?.past]]) {
        const cents=Math.round(stat?.orderSum*100);
        if(!/^[1-9]\d*$/.test(nm)||Object.hasOwn(days[date],nm)||
           stat?.period?.start!==date||stat.period.end!==date||
           !Number.isSafeInteger(stat.orderCount)||stat.orderCount<0||
           !Number.isFinite(stat.orderSum)||!Number.isSafeInteger(cents)||cents<0)
          throw Error('WB_FUNNEL_FIELDS');
        days[date][nm]={orders:stat.orderCount,amountCents:cents};
      }
    }
    if(rows.length<1000)return days;
  }
  throw Error('WB_FUNNEL_PAGES');
}

// Обновляем сегодня и вчера каждые 15 минут, предыдущие четыре недели — раз в шесть часов.
// После простоя подбираем пропущенные дни в пределах доступной истории.
export function nextFunnelPair(rows,now) {
  const today=historyDay(now);
  const byDay=new Map(rows.map(row=>[row.key.slice(-10),row]));
  for(let i=0;i<364;i+=2) {
    const date=shift(today,-i);
    for(const d of [date,shift(date,-1)]) {
      if(d<'2026-04-01')return null;
      const saved=byDay.get(d);
      const checked=Date.parse(saved?.checked);
      if(!saved?.complete||!Number.isFinite(checked)||
          (i<30 && now.getTime()-checked >= (i?6:0.25)*3600000))return date;
    }
  }
  return null;
}
