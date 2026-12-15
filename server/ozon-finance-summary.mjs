import {LOGISTICS_TYPES, moneyCents} from './logistics-history.mjs';
import {ozonUsesSeparateBonus,salesWithCoinvestment} from './ozon-rnp-tax.mjs';

export const OZON_MOSKVIN = Object.freeze({project:'droprise', accountId:'738786', month:'2026-10', from:'2026-10-01', to:'2026-10-31'});
const days = Array.from({length:31}, (_, i) => `2026-10-${String(i+1).padStart(2,'0')}`);
const daySet = new Set(days);
const skuFees = new Map([[1,'acquiring'],[3,'advertising'],[54,'advertising'],[74,'advertising'],[96,'advertising']]);
export const ozonAccountAccrualTypes = new Set([12,18,20,38,39,52,57,76,77,84,126]);
const moscowDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Moscow', year:'numeric', month:'2-digit', day:'2-digit'});
const ordersOn = posting => moscowDate.format(new Date(posting.created));
const amount = value => moneyCents({amount:value,currency:'RUB'});
const number = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error('Некорректное количество в данных Ozon');
  return parsed;
};
const feeGroup = type => LOGISTICS_TYPES.has(type) ? 'logistics' : skuFees.get(type) || 'other';
const sum = (items, select) => items.reduce((total, item) => total + select(item), 0);

export function ozonSellerTotalCents(price, saleCents, units = 1) {
  try {
    const cents = Math.abs(moneyCents(price)) * units;
    return Number.isSafeInteger(cents) && cents > 0 ? Math.sign(saleCents) * cents : null;
  } catch (error) {
    if (!String(error.message).startsWith('LOGISTICS_')) throw error;
    return null;
  }
}

// В переходном формате обе комиссии могут присутствовать одновременно.
// Меняем поле только для единственной позиции, если сумма совпала до копейки.
export function forEachOzonItemAccrual(row, typeNames, add) {
  const products=row.posting?.products;
  const fee=products?.length===1 && products[0].commission;
  if (!fee?.sale_commission || !fee.commission || !row.total_amount) {
    return itemAccrualParts(row,typeNames,add);
  }
  const parts=[];
  let total=itemAccrualParts(row,typeNames,(...part)=>parts.push(part));
  const expected=moneyCents(row.total_amount);
  if (total!==expected && fee.bonus && moneyCents(fee.bonus)===0) {
    const commission=parts.find(part=>part[1]==='commission');
    const alternative=moneyCents(fee.commission);
    if (commission && total-commission[3]+alternative===expected) {
      commission[3]=alternative;
      total=expected;
    }
  }
  for (const part of parts) add(...part);
  return total;
}

function itemAccrualParts(row, typeNames, add) {
  let total = 0;
  const record = (product, kind, title, amount, saleCommission, typeId) => {
    const cents = moneyCents(amount);
    add(product.sku, kind, title, cents, product.quantity, saleCommission, typeId);
    total += cents;
  };
  const recordFee = (product, fee) => {
    const type = Number(fee.type_id);
    record(product, feeGroup(type), typeNames.get(type) || `Операция ${type}`, fee.accrued,undefined,type);
  };
  for (const product of row.posting?.products || []) {
    const commission = product.commission;
    if (commission) {
      record(product, 'realization', 'Реализация за вычетом возвратов', commission.sale_amount, commission);
      record(product, 'commission', 'Вознаграждение Ozon', commission.sale_commission ?? commission.commission);
      if (ozonUsesSeparateBonus(commission)) record(product, 'realization', 'Баллы за скидки', commission.bonus);
    }
    for (const fee of product.delivery?.services || []) recordFee(product, fee);
  }
  for (const product of row.item_fees?.fees || []) {
    for (const fee of product.fees) recordFee(product, fee);
  }
  return total;
}

export function validOzonFinanceRange(from,to) {
  return daySet.has(from) && daySet.has(to) && from <= to;
}

export function buildOzonFinancePilot({accrualDays, types, catalog, orders, clicks, compensation, buyouts = null, costs = [], campaignClicks = {}}) {
  if (accrualDays.length !== days.length || accrualDays.some((row, i) => row.day !== days[i] || !Array.isArray(row.accruals))) {
    throw new Error('В источнике должны быть все 31 день октября');
  }
  const typeNames = new Map(types.map(type => [type.id, type.description]));
  const skuToCode = new Map();
  const names = new Map();
  const postingSkus = new Map();
  function register(sku,code,name) {
    if (!sku || !code) return;
    sku = String(sku);
    code = String(code);
    const previous = skuToCode.get(sku);
    if (previous && previous !== code) throw new Error(`Несовпадающие артикулы Ozon SKU ${sku}`);
    skuToCode.set(sku,code);
    if (name && !names.has(code)) names.set(code,name);
  }
  function identifyPosting(number,sku) {
    if (!number || !sku) return;
    if (!postingSkus.has(number)) postingSkus.set(number,new Set());
    postingSkus.get(number).add(String(sku));
  }
  for (const product of catalog) for (const sku of product.skus) register(sku,product.offer,product.name);
  for (const line of compensation.lines) register(line.sku,line.offer,line.name);
  for (const line of buyouts || []) register(line.sku,line.offer,line.name);
  for (const posting of orders) for (const product of posting.products) {
    register(product.sku,product.offer,product.name);
    identifyPosting(posting.id,product.sku);
  }
  for (const {accruals} of accrualDays) for (const row of accruals) {
    for (const product of row.posting?.products || []) identifyPosting(row.unit_number,product.sku);
    for (const product of row.item_fees?.fees || []) identifyPosting(row.unit_number,product.sku);
  }

  const products = new Map();
  const account = new Map();
  const pending = new Map();
  const totals = new Map();
  const orderRows = new Map();
  const seen = new Set();
  let compensationAccrual = null;
  const codeOf = sku => skuToCode.get(String(sku)) || `SKU ${sku}`;
  function productRow(day,sku) {
    const code = codeOf(sku);
    const key = day + '\u0001' + code;
    if (!products.has(key)) products.set(key,{day,code,name:names.get(code)||code,unmapped:!skuToCode.has(String(sku)), sold:0, returned:0, bought:0, costCents:null, lines:{}});
    return products.get(key);
  }
  function addProduct(day,sku,kind,title,cents) {
    const row = productRow(day,sku);
    row.lines[kind] ??= {};
    row.lines[kind][title] = (row.lines[kind][title] || 0) + cents;
    return row;
  }
  function addOperation(bucket,day,type,cents,note) {
    const group = [38,39,84].includes(type) ? 'packaging' : String(type);
    const key = day + ':' + group + ':' + (note || '');
    const label = group === 'packaging' ? 'Дополнительная упаковка, упаковка партнёрами и материалы' : typeNames.get(type) || `Операция ${type}`;
    if (!bucket.has(key)) bucket.set(key,{day,label,cents:0,count:0,...(note ? {note} : {})});
    const row = bucket.get(key);
    row.cents += cents;
    row.count++;
  }
  for (const {day,accruals} of accrualDays) {
    const daily = {day, transactions:0, financeCents:0, financeClicksCents:0, productClicksCents:0, campaignClicksCents:campaignClicks[day] ?? null};
    totals.set(day,daily);
    for (const row of accruals) {
      if (row.date !== day || !row.accrual_id || seen.has(String(row.accrual_id))) throw new Error(`Неверная дата или дубль начисления ${row.accrual_id}`);
      seen.add(String(row.accrual_id));
      const expected = moneyCents(row.total_amount);
      daily.financeCents += expected;
      daily.transactions++;
      let actual = forEachOzonItemAccrual(row, typeNames, (sku, kind, title, cents, quantity, commission) => {
        const target = addProduct(day, sku, kind, title, cents);
        if (commission && cents !== 0 && target.beforeSppCents !== null) {
          const value = ozonSellerTotalCents(commission.seller_price,cents);
          target.beforeSppCents = value == null ? null : (target.beforeSppCents ?? 0) + value;
        }
        if (commission && cents !== 0 && target.salesWithCoinvestmentCents !== null) {
          const value = salesWithCoinvestment(commission,cents);
          target.salesWithCoinvestmentCents = value == null ? null : (target.salesWithCoinvestmentCents ?? 0) + value;
        }
        if (commission && cents > 0) {
          target.sold += number(quantity);
          target.salesCents = (target.salesCents ?? 0) + cents;
        }
        if (commission && cents < 0) target.returned += number(quantity);
      });
      if (row.non_item_fee) {
        const type = row.non_item_fee.type_id;
        if (type === 25) {
          if (compensationAccrual) throw new Error('Отчёт компенсаций нужно сверить с несколькими начислениями');
          compensationAccrual = {day,expected};
        } else if (type === 41) {
          daily.financeClicksCents += expected;
        } else if (ozonAccountAccrualTypes.has(type)) {
          const note = type === 57 && row.unit_number ? `Период услуг ${row.unit_number}` : null;
          addOperation(account,day,type,expected,note);
        } else {
          const skus = postingSkus.get(row.unit_number);
          if (type === 92 && skus?.size === 1) {
            addProduct(day,[...skus][0],'other',typeNames.get(type),expected);
          } else {
            addOperation(pending,day,type,expected);
          }
        }
        actual += expected;
      }
      if (row.container_fees || actual !== expected) throw new Error(`Расхождение начисления Ozon ${row.accrual_id}: ${actual} / ${expected}`);
    }
  }
  if (!compensationAccrual || compensation.day !== compensationAccrual.day ||
    sum(compensation.lines,line=>line.cents) !== compensationAccrual.expected) throw new Error('Суммы отчёта о товарных компенсациях и начислений расходятся');
  for (const line of compensation.lines) addProduct(compensation.day,line.sku,'compensation',`Товарная компенсация · отчёт № ${compensation.number}`,line.cents);

  for (const click of clicks) {
    if (!daySet.has(click.day) || !click.sku || !Number.isSafeInteger(click.cents)) throw new Error('Некорректная строка Ozon Performance');
    addProduct(click.day,click.sku,'advertising','Оплата за клик · Performance',-click.cents);
    totals.get(click.day).productClicksCents -= click.cents;
  }
  for (const buyout of buyouts || []) {
    if (!daySet.has(buyout.day)) throw new Error('Нужна дата выкупа Ozon за октябрь');
    const target = addProduct(buyout.day,buyout.sku,'buyout','Выкуп Ozon',amount(buyout.amount));
    target.bought += number(buyout.quantity);
  }
  for (const cost of costs) {
    if (!daySet.has(cost.day) || !Number.isSafeInteger(cost.cents)) throw new Error('Некорректная себестоимость');
    const row = productRow(cost.day,cost.sku);
    if (row.costCents !== null) throw new Error('Повторная себестоимость артикула за день');
    row.costCents = cost.cents;
  }

  const orderIds = new Set();
  for (const posting of orders) {
    if (!posting.id || !posting.created || !posting.status || !Number.isFinite(Date.parse(posting.created))) throw new Error('Поля заказа Ozon отсутствуют');
    if (orderIds.has(posting.id)) throw new Error('Дубль отправления Ozon в выгрузке заказов');
    orderIds.add(posting.id);
    if (posting.status === 'cancelled') continue;
    const day = ordersOn(posting);
    if (!daySet.has(day)) continue;
    for (const product of posting.products) {
      const code = codeOf(product.sku);
      const key = day + '\u0001' + code;
      if (!orderRows.has(key)) orderRows.set(key,{day,code,name:names.get(code)||code,quantity:0,cents:0});
      const target = orderRows.get(key);
      const quantity = number(product.quantity);
      target.quantity += quantity;
      target.cents += moneyCents(product.price) * quantity;
    }
  }
  return {
    version:1, ...OZON_MOSKVIN, buyoutsAvailable:buyouts !== null, compensationReport:compensation.number,
    daily:[...totals.values()], products:[...products.values()], orders:[...orderRows.values()], account:[...account.values()], pending:[...pending.values()],
  };
}

const lineSum = (lines, kind) => sum(Object.values(lines[kind] || {}),x=>x);
const netLines = lines => sum(Object.keys(lines).filter(kind=>kind!=='buyout'),kind=>lineSum(lines,kind));

export function summarizeOzonFinance(pilot,from,to) {
  const inRange = row => row.day >= from && row.day <= to;
  const rollup = new Map();
  const included = pilot.products.filter(inRange);
  let costCoverage = 0, costNeeded = 0;
  for (const row of included) {
    const target = rollup.get(row.code) || {code:row.code,name:row.name,unmapped:row.unmapped, sold:0, returned:0, bought:0, lines:{}, costCents:0, missingCost:false};
    rollup.set(row.code,target);
    for (const key of ['sold','returned','bought']) target[key] += row[key];
    if (row.sold || row.returned || row.bought) {
      costNeeded++;
      if (row.costCents !== null) {
        target.costCents += row.costCents;
        costCoverage++;
      } else {
        target.missingCost = true;
      }
    }
    for (const [kind,lines] of Object.entries(row.lines)) {
      const sub = target.lines[kind] ??= {};
      for (const [label,cents] of Object.entries(lines)) sub[label] = (sub[label] || 0) + cents;
    }
  }
  const pending = pilot.pending.filter(inRange);
  const account = pilot.account.filter(inRange);
  const products = [...rollup.values()].map(({missingCost,...row}) => {
    const realizationCents = lineSum(row.lines,'realization');
    const netAccrualCents = netLines(row.lines);
    const buyoutCents = pilot.buyoutsAvailable ? lineSum(row.lines,'buyout') : null;
    const costCents = missingCost ? null : row.costCents;
    // Отчёт о выкупах показывается справочно, пока его связь с начислениями не подтверждена.
    const profitCents = costCents === null ? null : netAccrualCents - costCents;
    const roi = costCents > 0 && profitCents !== null ? profitCents / costCents * 100 : null;
    return {...row, realizationCents, netAccrualCents, buyoutCents, costCents, profitCents, roi};
  }).sort((a,b)=>b.realizationCents-a.realizationCents || a.code.localeCompare(b.code));
  const allDays = pilot.daily.filter(inRange);
  const chart = allDays.map(row=>({day:row.day,quantity:0,orderedCents:0,clickCents:-row.productClicksCents}));
  const byDay = new Map(chart.map(row=>[row.day,row]));
  const structure = new Map();
  for (const order of pilot.orders.filter(inRange)) {
    const day = byDay.get(order.day);
    day.quantity += order.quantity;
    day.orderedCents += order.cents;
    const group = structure.get(order.code) || {code:order.code,name:order.name,quantity:0};
    structure.set(order.code,group);
    group.quantity += order.quantity;
  }
  const expenses = sum(account.filter(row=>row.cents < 0),row=>row.cents);
  const credits = sum(account.filter(row=>row.cents > 0),row=>row.cents);
  const attributionDifference = sum(allDays,row=>row.financeClicksCents-row.productClicksCents);
  const pendingCents = sum(pending,row=>row.cents);
  const itemCents = sum(products,row=>row.netAccrualCents);
  const financeCents = sum(allDays,row=>row.financeCents);
  const costedProducts = products.filter(row=>row.costCents!==null && (row.sold || row.returned));
  if (itemCents+expenses+credits+attributionDifference+pendingCents !== financeCents) throw new Error('Октябрьская сводка не сходится с начислениями Ozon');
  const totals = {
    transactions:sum(allDays,row=>row.transactions),
    realizationCents:sum(products,row=>row.realizationCents), itemCents, financeCents,
    expenses, credits, attributionDifference, pendingCents,
    buyoutCents:pilot.buyoutsAvailable ? sum(products,row=>row.buyoutCents) : null,
    compensationCents:sum(products,row=>lineSum(row.lines,'compensation')),
    commissionCents:sum(products,row=>lineSum(row.lines,'commission')),
    logisticsCents:sum(products,row=>lineSum(row.lines,'logistics')),
    adCents:sum(products,row=>lineSum(row.lines,'advertising')),
    acquiringCents:sum(products,row=>lineSum(row.lines,'acquiring')),
    otherCents:sum(products,row=>lineSum(row.lines,'other')),
    costCoverage,costNeeded,
    costedProducts:costedProducts.length,
    knownProfitCents:costedProducts.length ? sum(costedProducts,row=>row.profitCents) : null,
    profitCents:costNeeded && costCoverage===costNeeded ? sum(products,row=>row.profitCents) : null,
    quantity:sum(chart,row=>row.quantity), orderedCents:sum(chart,row=>row.orderedCents), clickCents:sum(chart,row=>row.clickCents),
    campaignClicksDifference:allDays.every(row=>row.campaignClicksCents!==null)
      ? sum(allDays,row=>row.campaignClicksCents+row.productClicksCents) : null,
  };
  return {from,to,totals,products,account,pending,chart,structure:[...structure.values()].sort((a,b)=>b.quantity-a.quantity || a.code.localeCompare(b.code)),compensationReport:pilot.compensationReport};
}

export async function loadOzonFinancePilot(pool) {
  const result = await pool.query(`
    select p.payload, p.loaded_at
    from app_private.ozon_finance_pilots p
    join droprise_settings s on s.key='ozCfg' and s.value->>'clientId'=p.account_id
    where p.project=$1 and p.account_id=$2 and p.month=$3::date
  `,[OZON_MOSKVIN.project,OZON_MOSKVIN.accountId,OZON_MOSKVIN.from]).catch(error=>{
    if (error.code==='42P01') return {rows:[]};
    throw error;
  });
  const pilot=result.rows[0];
  if (!pilot) return null;
  if (pilot.payload.version!==1 || Object.entries(OZON_MOSKVIN).some(([key,value])=>pilot.payload[key]!==value)) {
    throw new Error('Снимок сводки не соответствует кабинету и периоду');
  }
  return {payload:pilot.payload, loadedAt:pilot.loaded_at};
}

export async function loadOzonFinanceSummary(pool,from,to) {
  const pilot = await loadOzonFinancePilot(pool);
  return pilot && {...summarizeOzonFinance(pilot.payload,from,to), loadedAt:pilot.loadedAt};
}
