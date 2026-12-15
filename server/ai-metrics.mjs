import {ApiError} from './data.mjs';
import {loadMarketSummary} from './market-summary.mjs';
import {loadOzonFinanceJournal} from './ozon-finance-journal.mjs';
import {marketSummary} from '../src/lib/marketSummary.js';
import {ozonOrderStats} from '../src/lib/ozonOrderStats.js';
import {filterOzonJournal} from '../src/lib/ozonJournalFilter.js';
import {advertisingMetrics} from '../src/lib/ozonJournalAds.js';
import {chartDays} from '../src/lib/summaryChart.js';

const percent=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
const money=n=>Number.isSafeInteger(n)?n/100:null;

async function reportFor(db,{project,market,from,to,code},resource) {
  const codes=new Set(code?[code]:[]);
  if (market!=='ozon') {
    const raw=await loadMarketSummary(db,project,market,from,to);
    if (code && !raw.products.some(p=>p.code===code)) return null;
    return marketSummary(raw,codes);
  }
  // Никакой фоновой дозагрузки изображений и фиксации себестоимости в запросе ИИ.
  const raw=await loadOzonFinanceJournal(db,project,from,to,{readOnly:true,lookupDisplays:false});
  if (!raw) return null;
  const {rows}=await db.query(`select key,payload from app_private.ozon_buyer_price_cache
    where project=$1 and key between $2 and $3 and payload->>'accountId'=$4`,
    [project,'ozBuyerDay:'+from,'ozBuyerDay:'+to,String(raw.accountId)]);
  const snapshots=Object.fromEntries(rows.map(row=>[row.key.slice(-10),row.payload]));
  const includeCancelled=resource==='summary';
  if (code && !raw.products.some(p=>p.code===code) &&
      !rows.some(r=>Object.hasOwn(r.payload.items??{},code) ||
        (includeCancelled && Object.hasOwn(r.payload.summaryOrders??{},code)))) return null;
  const table=project==='droprise'?'droprise_settings':'settings';
  const ozData=(await db.query(`
    select value->>'accountId' as "accountId",value->>'clientId' as "clientId",
      (select jsonb_object_agg(day,items) from jsonb_each(value->'dailyProducts') d(day,items)
       where day between $1 and $2) as "dailyProducts" from ${table} where key='ozSum'
  `,[from,to])).rows[0];
  const report=filterOzonJournal(raw,codes);
  return {...report,stats:ozonOrderStats(raw,snapshots,{codes,ozData,includeCancelled})};
}

// Только статус и время для текущего проекта, без идентификаторов и сумм кабинета.
async function reconciliation(db,{project,market,from,to}) {
  if(!(await db.query("select to_regclass('app_private.finance_status') as available")).rows[0]?.available)return [];
  const {rows}=await db.query(`select s.source,
    max(d.checked_at) as updated, count(d.day) filter(where d.issue is null and d.checked_at is not null) as days,
    count(d.day) filter(where d.issue is not null) as issues,
    (select jsonb_object_agg(to_char(v.month,'YYYY-MM'),v.status) from app_private.finance_status v
     where v.stream=s.id and v.month between date_trunc('month',$3::date) and $4::date) as months
    from app_private.finance_sources s left join app_private.finance_days d
    on d.stream=s.id and d.day between $3::date and $4::date
    where s.project=$1 and s.market=$2 group by s.id,s.source order by s.source`,[project,market,from,to]);
  return rows.map(({source,days,issues,updated,months})=>({source:source.split('-')[0],days:Number(days),
    issues:Number(issues),updated,months:months??{}}));
}

export async function readMetrics(db,resource,query,scopes) {
  const report=await reportFor(db,query,resource);
  if (!report) throw new ApiError(404,'Нет отчёта для указанной выборки');
  const {market}=query;
  const {stats,metrics,dailyMetrics}=report;
  const adOnly=resource==='ads';
  const withAds=scopes.includes('ads');
  const withProfit=!adOnly && scopes.includes('profit');
  function fields(metric,ads) {
    const result={};
    if (!adOnly) {
      result.realization=money(metric?.realizationCents);
      result.realizationUnits=metric?.realizationUnits??null;
      result.averageLogistics=money(metric?.averageLogisticsCents);
      result.penalties=money(metric?.penaltyCents);
    }
    if (withProfit) {
      result.profit=money(metric?.profitCents);
      result.roiPct=percent(metric?.roi);
      result.marginPct=percent(metric?.margin);
      result.profitPartial=!!(metric?.partial || metric?.partialProfit || metric?.profitCoverage ||
        metric?.reportCoverage || metric?.profitCents==null);
      result.estimated=market==='ym'||!!metric?.approximate;
    }
    if (withAds) {
      result.adSpend=money(ads?.expenseCents);
      // ДРР вместе с расходом позволяет восстановить реализацию.
      if (!adOnly) result.drrPct=percent(ads?.ratio);
    }
    return result;
  }

  const coverage={days:stats.days.length};
  if (!adOnly) {
    coverage.orderDays=stats.orders.count;
    coverage.pricedOrderDays=stats.orders.pricedDays;
    coverage.buyoutDays=stats.sales.count;
    coverage.pricedBuyoutDays=stats.sales.pricedDays;
    coverage.realizationDays=stats.days.filter(({day})=>dailyMetrics[day]?.realizationCents!=null).length;
    if (withProfit) coverage.profitDays=stats.days.filter(({day})=>dailyMetrics[day]?.profitCents!=null).length;
  }
  const ads=report.ads??advertisingMetrics(report,metrics.all.realizationCents);
  const days=chartDays(report,stats,market).map(({day,orders,ordersCents,sales,salesCents,adSpend,adRatio})=>{
    const metric=dailyMetrics[day];
    return {day,...(adOnly?{}:{orders,orderAmount:money(ordersCents),buyouts:sales,buyoutAmount:money(salesCents)}),
      ...fields(metric,{expenseCents:adSpend,ratio:adRatio})};
  });
  if (withAds) coverage.adDays=days.filter(row=>row.adSpend!=null).length;
  const result={currency:'RUB',coverage,
    partial:Object.values(coverage).some(n=>n<coverage.days) || !!report.partial ||
      !!metrics.all.partial || !!metrics.all.partialProfit || market==='ym'};
  if (withAds && market==='ym') result.adBasis='Только буст продаж';
  if(withProfit)result.reconciliation=await reconciliation(db,query);
  if (resource==='rnp') return {...result,days};
  const totals=fields(metrics.all,ads);
  if (!adOnly) {
    totals.orders=stats.orders.units;
    totals.orderAmount=stats.orders.pricedDays===stats.orders.count?money(stats.orders.cents):null;
    totals.buyouts=stats.sales.units;
    totals.buyoutAmount=stats.sales.pricedDays===stats.sales.count?money(stats.sales.cents):null;
    if (!query.code) result.topOrders=stats.top.map(({code,units})=>({code,units}));
  }
  return {...result,totals,...(adOnly?{days}:{})};
}
