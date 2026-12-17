import {loadWbRnp} from './wb-rnp.mjs';
import {buildWbAccrualHistory,wbProductLinks,payoutAccrual} from './wb-rnp-accruals.mjs';
import {WB_ABC_ORDERS_KEY} from './product-abc.mjs';
import {YM_CLIENT,YM_CAMPAIGNS} from './yandex-scope.mjs';
import {aggregateYmDays,reconcileYmOrders} from './yandex-rnp.mjs';
import {addYmRealization} from './yandex-realization.mjs';

function addWbOrders(days,snapshot,links) {
  if (!snapshot) return;
  const countsByDay = new Map(Object.entries(snapshot.history ?? {}));
  for (const [key,units] of Object.entries(snapshot.counts ?? {})) {
    const [nm,day] = key.split(':');
    if (!days[day] || day<snapshot.from || day>snapshot.to) continue;
    if (!countsByDay.has(day)) countsByDay.set(day,{});
    countsByDay.get(day)[nm] = units;
  }
  for (const [day,data] of Object.entries(days)) {
    const counts = countsByDay.get(day);
    if (!counts || !Object.keys(counts).length) continue;
    const orders = data.orders = Object.create(null);
    for (const [nm,units] of Object.entries(counts)) {
      if (!Number.isSafeInteger(units) || units < 0) { data.orders=null; break; }
      if (!units) continue;
      const code = links.get(nm) ?? 'WB '+nm;
      const item = orders[code] ??= {units:0,cents:0};
      item.units += units;
      const cents = snapshot.sellerCents?.[nm+':'+day];
      item.cents = item.cents != null && Number.isSafeInteger(cents) ? item.cents+cents : null;
    }
  }
}

// Для старых карточек без nmID допускаем только точное совпадение артикула
// с одной карточкой WB того же проекта. Явные связи не переназначаем.
function summaryProducts(products,catalogue) {
  const active=products.filter(row=>row.code)
    .map(row=>({code:String(row.code).trim(),wb:String(row.wb??'').trim()}));
  if (catalogue?.catalogueVersion!==1 || catalogue.error || !Array.isArray(catalogue.discovered)) return active;
  const claimed=new Set(active.map(row=>row.wb).filter(Boolean));
  const codes=new Set(),duplicates=new Set();
  for (const {code} of active) {
    if (codes.has(code)) duplicates.add(code);
    codes.add(code);
  }
  const byCode=new Map(),byNm=new Map();
  for (const card of catalogue.discovered) {
    if (card.market!=='wb' || !card.offerId || !/^\d+$/.test(card.wb)) continue;
    const code=String(card.offerId).trim(),nm=String(card.wb);
    byCode.set(code,byCode.has(code)?null:nm);
    byNm.set(nm,byNm.has(nm)?null:code);
  }
  for (const row of active) {
    const nm=byCode.get(row.code);
    if (!row.wb && nm && !duplicates.has(row.code) && !claimed.has(nm) && byNm.get(nm)===row.code) row.wb=nm;
  }
  return active;
}

async function wbDays(pool,project,from,to,days) {
  const table = project === 'melori' ? 'settings' : 'droprise_settings';
  const productTable = project === 'melori' ? 'products' : 'droprise_products';
  const [history,productRows,snapshot,catalogue] = await Promise.all([
    loadWbRnp(pool,project,from,to),
    pool.query("select data->>'code' as code,data->>'wb' as wb from "+productTable+" where coalesce(data->>'deletedAt','')=''"),
    pool.query('select value from '+table+' where key=$1',[WB_ABC_ORDERS_KEY]),
    pool.query("select value->'wb' as wb from "+table+" where key='marketAvailability'"),
  ]);
  const products=summaryProducts(productRows.rows,catalogue.rows[0]?.wb);
  const links = wbProductLinks(products);
  addWbOrders(days,snapshot.rows[0]?.value,links);
  // Воронка содержит все карточки кабинета. Заменяем день целиком,
  // чтобы не суммировать разные источники. Пустой полный отчёт даёт ноль.
  for (const [day,result] of Object.entries(days)) {
    const funnel=history.days[day]?.orderFunnel;
    if(!funnel?.complete || !funnel.items)continue;
    const entries=Object.entries(funnel.items);
    if(entries.some(([,item])=>!Number.isSafeInteger(item?.orders) ||
      item.orders<0 || !Number.isSafeInteger(item.amountCents) || item.amountCents<0))continue;
    const orders=Object.create(null);
    for (const [nm,item] of entries) {
      if(!item.orders)continue;
      const code=links.get(nm) ?? 'WB '+nm;
      const total=orders[code]??={units:0,cents:0};
      total.units+=item.orders;
      total.cents+=item.amountCents;
    }
    result.orders=orders;
  }
  for (const {finance} of Object.values(history.days)) {
    if (!finance) continue;
    if (finance.account) finance.account=payoutAccrual(finance.account);
    for (const item of Object.values(finance.items??{})) {
      if (item.accruals) item.accruals=payoutAccrual(item.accruals);
    }
  }
  const accruals = await buildWbAccrualHistory(pool,project,from,to,history,products,true);
  for (const [day,result] of Object.entries(days)) {
    const report = accruals.days[day];
    if (!report) continue;
    const {finance,advertising} = history.days[day];
    result.items = report.items;
    result.adsMissing = report.incomplete;
    result.account = finance.account;
    result.accountMissing = !!(finance.hasUnallocatedCharges && !finance.account);
    result.pending = [];
    for (const [nm,item] of Object.entries(finance.items)) {
      const code = links.get(nm);
      if (!code && item.accruals) result.pending.push({nm,...item.accruals,logisticsUnits:item.units});
      if (code && report.items[code]) {
        const product = report.items[code];
        product.logisticsUnits = (product.logisticsUnits ?? 0)+item.units;
      }
    }
    if (!report.incomplete) for (const [nm,item] of Object.entries(advertising.items)) {
      if (!links.has(nm) && item.spendCents>0 && !finance.items[nm]?.accruals?.lines.advertising) {
        result.pending.push({nm,advertisingEstimated:true,lines:{advertising:{'Продвижение WB · расходы кампаний':-item.spendCents}}});
      }
    }
  }
}

function verified(value) {
  return value?.complete && value.clientId === YM_CLIENT &&
    Array.isArray(value.campaignIds) && value.campaignIds.length === YM_CAMPAIGNS.length && YM_CAMPAIGNS.every(id=>value.campaignIds.includes(id));
}

async function ymDays(pool,from,to,days) {
  const {rows} = await pool.query(
    `select key,value
       from droprise_settings where (key between $1 and $2) or (key between $3 and $4)
       or (key between $5 and $6) or key='ymOrderCache:v1'`,
    ['ymDay:'+from,'ymDay:'+to,'ymLogisticsDay:'+from,'ymLogisticsDay:'+to,'ymServicesDay:'+from,'ymServicesDay:'+to]);
  const cache = rows.find(row=>row.key==='ymOrderCache:v1')?.value;
  reconcileYmOrders(cache,Object.fromEntries(rows.filter(r=>r.key.startsWith('ymDay:')).map(r=>[r.key.slice(6),r.value])),from,to);
  for (const {key,value} of rows) {
    const day = key.slice(-10);
    if (!days[day] || value?.day !== day || !value.complete || !value.items) continue;
    const result = days[day];
    if (key.startsWith('ymDay:') && verified(cache) && cache.coverageFrom<=day &&
        value.dateBasis==='order-created' && (value.clientId==null && value.campaignIds==null || verified(value))) {
      result.orders = Object.create(null);
      result.items = Object.create(null);
      result.deliveryIssues = !!value.issues?.length;
      for (const [code,item] of Object.entries(value.items)) {
        const {orders,orderSumCents,priceMissing,priceUnits,sales,feeCents,financeUnallocated} = item;
        result.orders[code] = {units:orders,cents:!priceMissing && priceUnits===orders ? orderSumCents : null};
        result.items[code] = {sales,salesCents:sales===0?0:item.salesCents,feeCents,financeUnallocated};
      }
    }
    if (key.startsWith('ymServicesDay:') && verified(value) && value.version===1) {
      result.services=value.items;
      result.serviceAccount=value.account;
      result.unassigned=value.unassigned;
    }
    if (key.startsWith('ymLogisticsDay:') && verified(value) && value.version===1) {
      result.logisticsIssues = !!value.issues?.length;
      result.logistics = Object.create(null);
      for (const [code,{services,logisticsUnits}] of Object.entries(value.items)) {
        result.logistics[code] = {services,logisticsUnits};
      }
    }
  }
  // В старых снимках есть только количество выкупов. Восстанавливаем сумму
  // из цен доставленных позиций, не переписывая зафиксированные дни РНП.
  const missing = new Set();
  for (const data of Object.values(days)) {
    for (const [code,item] of Object.entries(data.items??{})) {
      if (item.sales>0 && item.salesCents===undefined) missing.add(code);
    }
  }
  if (!missing.size || !verified(cache)) return;
  const source=Array.isArray(cache.orders)?cache:(await pool.query("select value from droprise_settings where key='ymOrderCache:v1'")).rows[0]?.value;
  if (!verified(source) || !Array.isArray(source.orders) || source.checkedAt!==cache.checkedAt) return;
  let rebuilt;
  try {
    rebuilt=aggregateYmDays(source.orders,[...missing],from,to);
  } catch {
    // Не выдаём неподтверждённую сумму и не теряем исходные количества.
    return;
  }
  for (const [day,data] of Object.entries(days)) {
    for (const [code,item] of Object.entries(data.items??{})) {
      const position=rebuilt[day].items[code];
      if (item.salesCents===undefined && position?.sales===item.sales && Number.isSafeInteger(position?.salesCents)) {
        item.salesCents=position.salesCents;
      }
    }
  }
}

export async function loadMarketSummary(pool,project,market,from,to) {
  const days = {};
  for (let t=Date.parse(from); t<=Date.parse(to); t+=86400000) days[new Date(t).toISOString().slice(0,10)] = {};
  if (market==='wb' && ['droprise','melori'].includes(project)) await wbDays(pool,project,from,to,days);
  else if (market==='ym' && project==='droprise') {
    await ymDays(pool,from,to,days);
    await addYmRealization(pool,from,to,days);
  }
  else throw Error('MARKET_SCOPE');
  const codes = new Set();
  for (const day of Object.values(days)) {
    for (const item of day.pending??[]) codes.add('WB '+item.nm);
    for (const data of [day.items,day.orders,day.logistics,day.services,day.realization]) {
      for (const code of Object.keys(data ?? {})) codes.add(code);
    }
  }
  return {project,market,from,to,days,products:[...codes].map(code=>({code}))};
}
