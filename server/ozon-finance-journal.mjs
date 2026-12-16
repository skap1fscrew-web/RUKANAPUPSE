import accrualTypes from './ozon-accrual-types.json' with {type:'json'};
import {historyDay} from './history-policy.mjs';
import {LOGISTICS_TYPES,logisticsPerSale,moneyCents} from './logistics-history.mjs';
import {forEachOzonItemAccrual,loadOzonFinancePilot,ozonAccountAccrualTypes,ozonSellerTotalCents,OZON_MOSKVIN} from './ozon-finance-summary.mjs';
import {catalogueIndex,FINANCE_SOURCE,loadOzonAdvertisingByDay,postingProducts} from './ozon-rnp-accruals.mjs';
import {ozonIncomeTax,ozonIncomeTaxSettings,salesWithCoinvestment} from './ozon-rnp-tax.mjs';
import {loadOzonTaxSettings} from './tax-settings.mjs';
import {resolveOzonJournalCosts} from './ozon-journal-costs.mjs';
import {loadOzonBuyoutDays,separateBuyouts} from './ozon-buyout-history.mjs';
import {journalCategory} from './ozon-journal-categories.mjs';
import {lookupOzonProductDisplays,ozonProductDisplay} from './ozon-product-display.mjs';

const names = new Map(Object.entries(accrualTypes).map(([id,name]) => [Number(id),name]));
const penaltyTypes = new Set([89,90,91,92,93,94,139]);
const penaltyTitles = new Set([...penaltyTypes].map(type=>names.get(type)));
const logisticsTitles = new Set([...LOGISTICS_TYPES].map(type=>names.get(type)));
const total = (rows,key) => rows.reduce((sum,row) => sum + row[key],0);
const baseCode = value => String(value ?? '').split('_')[0];
const dayRange = (from,to) => Array.from({length:Math.round((Date.parse(to)-Date.parse(from))/86400000)+1},
  (_,i) => new Date(Date.parse(from)+i*86400000).toISOString().slice(0,10));
const isMoneyError = error => String(error.message).startsWith('LOGISTICS_');

export function liveJournalDay(snapshot, links, adverts, postings) {
  const {day,accruals} = snapshot;
  const rows = [], sales = [], ids = new Set();
  const mirrors = new Map();
  let financeCents = 0, cpcCents = 0;
  let productsIncomplete = false;
  function add(row) {
    if (row.cents !== 0) rows.push({day,source:'Ozon Finance',id:day+':'+rows.length,...row});
  }
  for (const raw of accruals) {
    const ref = String(raw.accrual_id ?? '');
    const posting = String(raw.unit_number ?? '');
    if (raw.date !== day || !ref || ids.has(ref)) return null;
    ids.add(ref);
    let cents;
    try { cents = moneyCents(raw.total_amount); }
    catch (error) { if (isMoneyError(error)) return null; throw error; }
    financeCents += cents;
    if (raw.non_item_fee) {
      const type = Number(raw.non_item_fee.type_id);
      if (type === 41 && adverts) { cpcCents += cents; continue; }
      const skus = type === 92 ? postings.get(posting) : null;
      const sku = skus?.size === 1 ? skus.values().next().value : null;
      const code = sku ? links.get(sku) : null;
      const account = ozonAccountAccrualTypes.has(type);
      const kind = code ? 'other' : account ? 'account' : [3,41,47,54,74,96].includes(type) ? 'advertising' : type === 25 ? 'compensation' : 'other';
      add({scope:code?'item':account?'account':'pending',code,sku,kind,typeId:type,title:names.get(type) ?? `Операция ${type}`,cents,ref,posting});
      if (cents && type === 41) productsIncomplete = true;
      continue;
    }
    const parts = [];
    let actual;
    try { actual = forEachOzonItemAccrual(raw,names,(...part) => parts.push(part)); }
    catch (error) { if (!isMoneyError(error)) throw error; }
    if (actual !== cents) {
      add({scope:'pending',kind:'other',title:'Начисление без подтверждённой разбивки',cents,ref,posting,unconfirmedTax:true});
      productsIncomplete = true;
      continue;
    }
    for (const [skuValue,kind,title,amount,quantity,commission,typeId] of parts) {
      const sku = String(skuValue ?? '');
      const code = links.get(sku);
      const sale = commission && amount !== 0;
      add({scope:code?'item':'pending',code,sku,kind:sale?(amount>0?'sale':'refund'):kind,
        title:sale?(amount>0?'Реализация':'Возврат продажи'):title,cents:amount,typeId,ref,posting});
      if (!code && amount) productsIncomplete = true;
      if (sale) {
        const units = Number(quantity);
        const salePart={day,code:code ?? null,sku,ref,posting,cents:amount,
          beforeSppCents:ozonSellerTotalCents(commission.seller_price,amount),
          units:Number.isSafeInteger(units)&&units>0?units:null,taxBase:salesWithCoinvestment(commission,amount)};
        sales.push(salePart);
        // Полное сторно и повторное начисление зеркальны вплоть до услуг доставки.
        // Само совпадение суммы и даты не исключает реальный возврат.
        const sign=Math.sign(amount);
        if (posting && sku && salePart.units && raw.posting?.products?.length===1 &&
            parts.some(([,group,,value])=>group==='logistics'&&value*sign<0)) {
          const lines=parts.map(([id,group,,value,,,type])=>[id,group,type,value*sign]).sort();
          const key=JSON.stringify([posting,sku,units,cents*sign,Math.abs(salePart.beforeSppCents??0),lines]);
          const pair=mirrors.get(key)??{sold:0,refunds:[]};
          if (sign>0) pair.sold++;
          else pair.refunds.push(salePart);
          mirrors.set(key,pair);
        }
      }
    }
  }
  for (const {sold,refunds} of mirrors.values()) {
    for (const refund of refunds.slice(0,sold)) refund.reversal=true;
  }
  if (adverts) {
    for (const [sku,cents] of adverts) {
      const code = links.get(sku);
      add({scope:code?'item':'pending',code,sku,kind:'advertising',source:'Ozon Performance',title:'Оплата за клик',cents:-cents});
      if (!code && cents) productsIncomplete = true;
      cpcCents += cents;
    }
    add({scope:'pending',kind:'advertising',source:'Ozon Finance / Performance',title:'Разница по оплате за клик',cents:cpcCents});
  }
  if (total(rows,'cents') !== financeCents) return null;
  return {day,rows,sales,financeCents,productsIncomplete,updatedAt:snapshot.updated_at};
}

function archiveJournalDay(pilot,daily,products,account,pending) {
  const {day} = daily;
  const rows = [], sales = [];
  const add = row => { if (row.cents) rows.push({day,id:day+':'+rows.length,source:'Архив Ozon · по дням',...row}); };
  for (const item of products) {
    const code = item.unmapped ? null : baseCode(item.code);
    for (const [kind,lines] of Object.entries(item.lines)) {
      if (kind === 'buyout') continue;
      for (const [title,cents] of Object.entries(lines)) add({scope:code?'item':'pending',code,sku:code?null:item.code,kind,title,cents});
    }
    if (item.sold || item.returned) {
      const net=Object.values(item.lines.realization ?? {}).reduce((sum,cents)=>sum+cents,0);
      const gross=item.sold ? item.salesCents : 0;
      const returns=Number.isSafeInteger(gross) ? gross-(net-(item.lines.realization?.['Баллы за скидки']??0)) : null;
      sales.push({day,code,cents:net,
        ...(item.returned ? {refundCents:returns>0?returns:null,sku:item.unmapped?item.code:undefined} : {}),
        beforeSppCents:item.beforeSppCents,
        taxBase:item.salesWithCoinvestmentCents, costCents:item.costCents, archive:true,
        costStatus:item.costCents==null?'no-cost-snapshot':'archive',approximate:false,sold:item.sold,returned:item.returned});
    }
  }
  for (const item of account) add({...item,scope:'account',kind:'account',title:item.label});
  for (const item of pending) add({...item,scope:'pending',kind:'other',title:item.label});
  add({scope:'pending',kind:'advertising',title:'Разница по оплате за клик',cents:daily.financeClicksCents-daily.productClicksCents});
  if (total(rows,'cents') !== daily.financeCents) return null;
  return {day,rows,sales,financeCents:daily.financeCents,productsIncomplete:rows.some(row=>row.sku&&!row.code),updatedAt:pilot.loadedAt};
}

function registerProduct(products,row) {
  if (!row.code) return null;
  let entry = products.get(row.code);
  if (!entry) {
    entry = {code:row.code,accruals:0,profit:[]};
    products.set(row.code,entry);
  }
  return entry;
}

function addMarketplaceBuyouts(day,entries,links,productNames) {
  const {unique,overlap}=separateBuyouts(day.sales,entries);
  for (const entry of unique) {
    const {posting,sku,cents,units,name,offer} = entry;
    const code = baseCode(offer) || links.get(sku);
    if (code && name && !productNames.has(code)) productNames.set(code,name);
    if (!code) day.productsIncomplete = true;
    const returned = cents < 0;
    day.rows.push({day:day.day,id:day.day+':buyout:'+day.rows.length,scope:code?'item':'pending',
      kind:returned?'buyoutReturn':'buyout',title:returned?'Возвраты после выкупа':'Выкупы маркетплейсом',
      source:'Ozon · отчёт по выкупам',code,sku,posting,units,cents});
    day.sales.push({day:day.day,ref:`buyout:${posting}`,kind:returned?'buyoutReturn':'buyout',
      posting,code,sku,units,cents,taxBase:cents,beforeSppCents:entry.beforeSppCents});
  }
  return overlap;
}

const covered = row => Number.isSafeInteger(row.costCents)&&Number.isSafeInteger(row.taxCents);

function activityTotals(rows,hasFinanceDays) {
  if (!hasFinanceDays) return {realizationCents:null,realizationUnits:null,averageLogisticsCents:null,penaltyCents:null};
  const quantitiesKnown = !rows.some(row=>row.missingSaleQuantity);
  const deliveries = quantitiesKnown ? logisticsPerSale({
    soldUnits:total(rows,'soldUnits'),
    returnedUnits:total(rows,'returnedUnits'),
    expenseCents:-total(rows,'logisticsCents'),
  }) : null;
  return {
    realizationCents:rows.some(row=>row.missingBuyoutPrice)?null:total(rows,'realizationCents'),
    realizationUnits:deliveries&&!rows.some(row=>row.missingBuyoutQuantity)
      ? deliveries.netSoldUnits+total(rows,'buyoutNetUnits') : null,
    averageLogisticsCents:deliveries?.average==null ? null : Math.round(deliveries.average*100),
    logisticsExpenseCents:deliveries?.expenseCents??null,
    logisticsNetUnits:deliveries?.netSoldUnits??null,
    penaltyCents:total(rows,'penaltyCents'),
  };
}

function economics(rows,complete,approximate,hasDays,hasFinanceDays) {
  const missingCost = rows.filter(entry=>!Number.isSafeInteger(entry.costCents)).length;
  const missingTax = rows.filter(entry=>!Number.isSafeInteger(entry.taxCents)).length;
  const included = rows.filter(covered);
  // Расходы всего кабинета нельзя делить на себестоимость нескольких известных продаж.
  const partial = !complete || !hasFinanceDays || missingCost>0 || missingTax>0;
  const hasCalculation = included.length>0 || (hasDays&&!rows.length);
  const includedAccruals = total(included,'accrualsCents');
  const accrualsCents = hasCalculation ? includedAccruals : null;
  const excludedAccrualsCents = total(rows,'accrualsCents')-includedAccruals;
  const costCents = hasCalculation ? total(included,'costCents') : null;
  const taxCents = hasCalculation ? total(included,'taxCents') : null;
  const profitCents = hasCalculation&&!partial ? accrualsCents-costCents-taxCents : null;
  const missingBeforeSpp = included.some(entry=>entry.beforeSppCents===null);
  const beforeSppCents = hasCalculation&&!missingBeforeSpp ? total(included,'beforeSppCents') : null;
  // ДРР учитывает и те продажи, по которым ещё нет налога или себестоимости для расчёта прибыли.
  const realizationBeforeSppCents = complete&&hasFinanceDays&&rows.every(entry=>
    !entry.unconfirmedTax&&Number.isSafeInteger(entry.beforeSppCents)) ? total(rows,'beforeSppCents') : null;
  return {profitCents,accrualsCents,excludedAccrualsCents,costCents,taxCents,missingCost,missingTax,
    ...activityTotals(rows,hasFinanceDays),
    marketplaceBuyoutCents:complete&&hasFinanceDays&&!rows.some(row=>row.missingBuyoutPrice)
      ? total(rows,'marketplaceBuyoutCents') : null,
    marketplaceBuyoutUnits:complete&&hasFinanceDays&&!rows.some(row=>row.missingBuyoutQuantity)
      ? total(rows,'buyoutNetUnits') : null,
    beforeSppCents,missingBeforeSpp,realizationBeforeSppCents,
    approximate,partial,
    roi:profitCents!=null&&costCents>0 ? profitCents/costCents*100 : null,
    margin:profitCents!=null&&beforeSppCents>0 ? profitCents/beforeSppCents*100 : null};
}

function taxGroups(rows,sales,rates) {
  const groups = new Map();
  function group(code,scope) {
    const key=code?'item:'+code:scope;
    if (!groups.has(key)) groups.set(key,{
      code,costCents:0,taxCents:0,beforeSppCents:0,accrualsCents:0,
      realizationCents:0,soldUnits:0,returnedUnits:0,buyoutNetUnits:0,logisticsCents:0,penaltyCents:0,
      marketplaceBuyoutCents:0,
      lines:{realization:{},compensation:{}},hasTax:false,
    });
    return groups.get(key);
  }
  for (const row of rows) {
    // У операции 25 известна сумма по кабинету. Привязка к товару остаётся на сверке.
    const compensation=row.kind==='compensation'&&row.typeId===25;
    const entry=group(row.code,row.unconfirmedTax?'unconfirmed':compensation?'compensation':row.scope);
    entry.accrualsCents+=row.cents;
    if (row.kind==='sale'||row.kind==='refund'||(row.kind==='realization'&&row.title!=='Баллы за скидки')) {
      entry.realizationCents+=row.cents;
    }
    if (row.typeId==null?logisticsTitles.has(row.title):LOGISTICS_TYPES.has(row.typeId)) entry.logisticsCents+=row.cents;
    if (row.typeId==null?penaltyTitles.has(row.title):penaltyTypes.has(row.typeId)) entry.penaltyCents+=row.cents;
    if (row.unconfirmedTax) entry.unconfirmedTax=true;
    if (!['sale','refund','realization','buyout','buyoutReturn','compensation'].includes(row.kind)) continue;
    const kind = row.kind==='compensation'?'compensation':'realization';
    if (kind==='compensation' && row.scope==='pending' && !compensation) continue;
    entry.lines[kind].amount = (entry.lines[kind].amount ?? 0)+row.cents;
    if (kind==='compensation') entry.hasTax=true;
  }
  for (const sale of sales) {
    const entry = group(sale.code,sale.code?'item':'pending');
    if (sale.kind==='buyout'||sale.kind==='buyoutReturn') {
      if (Number.isSafeInteger(sale.beforeSppCents)) {
        entry.realizationCents+=sale.beforeSppCents;
        entry.marketplaceBuyoutCents+=sale.beforeSppCents;
      }
      else entry.missingBuyoutPrice=true;
      if (Number.isSafeInteger(sale.units)&&sale.units>0) entry.buyoutNetUnits+=Math.sign(sale.cents)*sale.units;
      else entry.missingBuyoutQuantity=true;
    } else {
      if (sale.archive) {
        entry.soldUnits+=sale.sold;
        entry.returnedUnits+=sale.returned;
      } else if (!Number.isSafeInteger(sale.units)) {
        entry.missingSaleQuantity=true;
      } else if (sale.cents>0) {
        entry.soldUnits+=sale.units;
      } else {
        entry.returnedUnits+=sale.units;
      }
    }
    entry.hasTax = true;
    entry.costCents = entry.costCents==null||!Number.isSafeInteger(sale.costCents) ? null : entry.costCents+sale.costCents;
    entry.beforeSppCents = entry.beforeSppCents===null||!Number.isSafeInteger(sale.beforeSppCents) ? null :
      entry.beforeSppCents+sale.beforeSppCents;
    entry.salesWithCoinvestmentCents = entry.salesWithCoinvestmentCents===null||!Number.isSafeInteger(sale.taxBase) ? null :
      (entry.salesWithCoinvestmentCents ?? 0)+sale.taxBase;
  }
  for (const entry of groups.values()) {
    if (entry.unconfirmedTax) entry.taxCents=null;
    else if (entry.hasTax) {
      if (entry.salesWithCoinvestmentCents===undefined) entry.salesWithCoinvestmentCents=0;
      entry.taxCents=ozonIncomeTax(entry,rates)?.totalCents ?? null;
    }
  }
  return groups;
}

export function summarizeOzonJournal(days,from,to,latest,today,taxRates,productNames,buyoutMissingDays=[]) {
  const entries = [], productTotals = new Map(), profit = [], itemProfit = [], costParts = [], taxParts = [];
  const dailyMetrics = {};
  let productsIncomplete = false, estimated = false, itemEstimated = false;
  for (const date of days) {
    const {day,rows,sales} = date;
    for (const row of rows) entries.push({...row,category:journalCategory(row)});
    productsIncomplete ||= date.productsIncomplete;
    const provisional = day === today;
    estimated ||= provisional || sales.some(sale=>sale.approximate);
    itemEstimated ||= provisional || date.productsIncomplete || sales.some(sale=>sale.code&&sale.approximate);
    for (const row of rows) {
      const product = registerProduct(productTotals,row);
      if (product&&row.scope==='item') product.accruals+=row.cents;
    }
    const groups = taxGroups(rows,sales,ozonIncomeTaxSettings(taxRates.get(day.slice(0,7))));
    // Те же налоговые группы, что и в итогах. Отсутствие финансового отчёта не означает нулевой день.
    const availableDay = date.financeAvailable!==false;
    const completeDay = !buyoutMissingDays.includes(day);
    const estimatedDay = provisional||sales.some(sale=>sale.approximate);
    const dayMetrics = entries => economics(entries,completeDay,estimatedDay,true,true);
    if (availableDay) dailyMetrics[day]=dayMetrics([...groups.values()]);
    for (const entry of groups.values()) {
      profit.push(entry);
      if (entry.hasTax&&covered(entry)) {
        taxParts.push({id:day+':tax:'+taxParts.length,day,code:entry.code,
          scope:entry.code?'item':'pending',source:'Налог, учтённый в ЧП',cents:-entry.taxCents});
      }
      const product = registerProduct(productTotals,entry);
      if (product) {
        if (availableDay) {
          product.dailyMetrics??={};
          product.dailyMetrics[day]=dayMetrics([entry]);
        }
        product.profit.push(entry);
        itemProfit.push(entry);
      }
    }
    for (const sale of sales) {
      const group=groups.get(sale.code?'item:'+sale.code:'pending');
      const included=covered(group);
      const exclusion=included?null:!Number.isSafeInteger(sale.costCents)?'missing-operation-cost':
        !Number.isSafeInteger(group.taxCents)?'missing-tax':'missing-product-day-cost';
      costParts.push({...sale,included,exclusion,id:day+':cost:'+costParts.length});
    }
  }
  const available = new Set(days.filter(row=>row.financeAvailable!==false).map(row=>row.day));
  const missingDays = dayRange(from,to).filter(day=>!available.has(day));
  const complete = missingDays.length === 0 && buyoutMissingDays.length === 0;
  const hasFinanceDays = available.size>0;
  const unallocated = entries.some(row=>row.scope==='pending');
  const products = [...productTotals.values()].map(({profit:groups,...row}) => ({...row,name:productNames.get(row.code)||row.code,
    metrics:economics(groups,complete,itemEstimated,days.length>0,hasFinanceDays)})).sort((a,b)=>a.code.localeCompare(b.code,'ru',{numeric:true}));
  return {from,to,latest,missingDays,dailyMetrics,rows:entries.sort((a,b)=>b.day.localeCompare(a.day)),
    costParts:costParts.sort((a,b)=>b.day.localeCompare(a.day)),taxParts,products,
    metrics:{all:economics(profit,complete,estimated,days.length>0,hasFinanceDays),
      items:economics(itemProfit,complete,itemEstimated||unallocated,days.length>0,hasFinanceDays)},
    coverage:{productsIncomplete,unallocated,buyoutMissingDays}};
}

function groupArchive(rows,from,to) {
  const byDay = new Map();
  for (const row of rows) {
    if (row.day<from||row.day>to) continue;
    const list=byDay.get(row.day)??[];
    list.push(row);
    byDay.set(row.day,list);
  }
  return byDay;
}

async function addProductDisplays(products,catalogue,recordedOffers,config,fetcher) {
  const byCode = new Map();
  for (const product of catalogue) {
    const code = baseCode(product.offer_id);
    if (code&&(!byCode.has(code)||product.offer_id===code)) byCode.set(code,product);
  }
  const withProfiles = products.map(product=>{
    const entry = byCode.get(product.code);
    const offer = entry?.offer_id ?? recordedOffers.get(product.code) ?? product.code;
    return {product,offer,profile:ozonProductDisplay(entry ?? {})};
  });
  const missing = withProfiles.filter(({profile})=>!profile.name||!profile.image).map(({offer})=>offer);
  const fetched = await lookupOzonProductDisplays(config,missing,fetcher);
  return withProfiles.map(({product,offer,profile})=>({...product,...profile,...fetched.get(offer)}));
}

export async function loadOzonFinanceJournal(pool,project,from,to,{today=historyDay(),readOnly=false,fetcher=fetch,lookupDisplays=true}={}) {
  const table = project==='droprise'?'droprise_settings':'settings';
  const config = (await pool.query(`
    select value->>'clientId' as account_id, ${lookupDisplays?"value->>'apiKey'":"null"} as api_key,
      nullif(value->>'perfId','') is not null as performance
    from ${table} where key='ozCfg'
  `)).rows[0];
  const accountId = config?.account_id;
  if (!accountId) return null;
  const isMoskvin = project===OZON_MOSKVIN.project&&accountId===OZON_MOSKVIN.accountId;
  const [history,catalogue,adverts,pilot,taxRates,latest,{days:buyoutDays,monthlyDays}] = await Promise.all([
    pool.query(`select accrual_day::text as day, updated_at, payload->'accruals' as accruals
      from app_private.ozon_logistics_days where project=$1 and accrual_day between $2::date and $3::date
       and payload->>'accountId'=$4 and payload->>'source'=$5 and jsonb_typeof(payload->'accruals')='array'
      order by accrual_day`,[project,from,to,accountId,FINANCE_SOURCE]),
    pool.query(`select payload->'products' as products from app_private.stock_snapshots
      where project=$1 and marketplace='ozon' and account_id=$2 order by snapshot_day desc limit 1`,[project,accountId]),
    config.performance?loadOzonAdvertisingByDay(pool,table,accountId,from,to):new Map(),
    isMoskvin&&from<=OZON_MOSKVIN.to&&to>=OZON_MOSKVIN.from?loadOzonFinancePilot(pool):null,
    loadOzonTaxSettings(pool,project,accountId,from.slice(0,7),to.slice(0,7)),
    pool.query(`select min(accrual_day)::text as first,max(accrual_day)::text as last
      from app_private.ozon_logistics_days where project=$1 and payload->>'accountId'=$2
      and payload->>'source'=$3 and jsonb_typeof(payload->'accruals')='array'`,[project,accountId,FINANCE_SOURCE]),
    loadOzonBuyoutDays(pool,project,accountId,from,to),
  ]);
  const catalogueProducts=catalogue.rows[0]?.products ?? [];
  const links=catalogueIndex(catalogueProducts);
  const productNames = new Map(catalogueProducts.filter(row=>row.offer_id&&row.name).map(row=>[baseCode(row.offer_id),row.name]));
  const recordedOffers = new Map();
  const postings=postingProducts(history.rows);
  const dayMap=new Map();
  if (pilot) {
    const products=groupArchive(pilot.payload.products,from,to);
    const account=groupArchive(pilot.payload.account,from,to);
    const pending=groupArchive(pilot.payload.pending,from,to);
    for (const daily of pilot.payload.daily) {
      const {day}=daily;
      if (day<from||day>to) continue;
      const items=products.get(day)??[];
      for (const row of items) {
        if (row.unmapped) continue;
        const code = baseCode(row.code);
        if (!productNames.has(code)) productNames.set(code,row.name);
        if (!recordedOffers.has(code)) recordedOffers.set(code,row.code);
      }
      const result=archiveJournalDay(pilot,daily,items,account.get(day)??[],pending.get(day)??[]);
      if (result) dayMap.set(day,result);
    }
  }
  const live=[];
  for (const snapshot of history.rows) {
    if (dayMap.has(snapshot.day)) continue;
    const date=liveJournalDay(snapshot,links,adverts.get(snapshot.day),postings);
    if (!date) continue;
    dayMap.set(date.day,date);
    live.push(date);
  }
  const buyoutMissingDays = [...dayMap.keys()].filter(day=>day>='2025-01-01'&&!buyoutDays.has(day));
  const archiveBuyoutCosts = [];
  for (const [day,entries] of buyoutDays) {
    if (!entries.length) continue;
    for (const entry of entries) if (entry.offer) recordedOffers.set(baseCode(entry.offer),entry.offer);
    const date = dayMap.get(day) ?? {day,rows:[],sales:[],financeAvailable:false};
    dayMap.set(day,date);
    const start = date.sales.length;
    if (addMarketplaceBuyouts(date,entries,links,productNames)) buyoutMissingDays.push(day);
    if (!live.includes(date)) archiveBuyoutCosts.push({day,sales:date.sales.slice(start)});
  }
  await resolveOzonJournalCosts(pool,project,accountId,[...live,...archiveBuyoutCosts],{today,readOnly});
  const dates=latest.rows[0];
  const first=isMoskvin&&(!dates.first||OZON_MOSKVIN.from<dates.first)?OZON_MOSKVIN.from:dates.first;
  const report = summarizeOzonJournal([...dayMap.values()],from,to,dates.last??(pilot?OZON_MOSKVIN.to:null),today,taxRates,productNames,buyoutMissingDays);
  const products = await addProductDisplays(report.products,catalogueProducts,recordedOffers,{clientId:accountId,apiKey:config.api_key},fetcher);
  report.coverage.monthlyBuyoutDays=monthlyDays;
  return {...report,products,first,accountId};
}
