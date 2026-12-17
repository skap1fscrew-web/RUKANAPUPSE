import {historyDay, isFrozenDay} from './history-policy.mjs';
import {addOzonRnpProfit} from './ozon-rnp-profit.mjs';
import {estimateIncomeTax, ozonIncomeTaxSettings} from './ozon-rnp-tax.mjs';
import {loadTaxSettings} from './tax-settings.mjs';
import {taxEntities} from './tax-entities.mjs';

export const WB_ACCRUALS_VERSION = 2;

const expenses = [
  ['deliveryService', 'logistics', 'Доставка и возвраты'],
  ['paidStorage', 'other', 'Хранение'],
  ['paidAcceptance', 'other', 'Приёмка и обработка товара'],
  ['penalty', 'other', 'Штрафы'],
  ['deduction', 'other', 'Прочие удержания'],
];
const loyalty = [
  ['cashbackAmount', 'Списания за начисленный кешбэк', -1],
  ['cashbackCommissionChange', 'Участие в программе лояльности', -1],
  ['cashbackDiscount', 'Компенсация скидки по программе лояльности', 1],
];
export const wbAccrualFields = [
  'sellerOperName', 'bonusTypeName', 'retailAmount', 'forPay', 'additionalPayment',
  ...expenses.slice(1).map(([field]) => field),
  ...loyalty.map(([field]) => field),
];

const money = value => {
  if (!['string', 'number'].includes(typeof value) || !/^-?\d+(?:\.\d+)?$/.test(String(value))) return null;
  const amount = Number(value);
  const cents = Math.sign(amount) * Math.round(Math.abs(amount) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
};
const promotion = /(?:вб|wb)[ .-]*продвижение|продвижение (?:товар|на wb)|реклам/i;

function addLine(item, group, title, cents) {
  if (!cents) return;
  const lines = item.lines[group] ??= {};
  lines[title] = (lines[title] ?? 0) + cents;
  item.amountCents += cents;
}

export function addWbAccrualRow(item, row) {
  const operation = row.sellerOperName;
  const sign = row.docTypeName === 'Возврат' ? -1 : row.docTypeName === 'Продажа' ? 1 : 0;
  const retail = money(row.retailAmount);
  const payout = money(row.forPay);
  const quantity = Number(row.quantity);
  const isSale = operation === 'Продажа' && sign === 1;
  const isReturn = operation === 'Возврат' && sign === -1;
  const incomplete = () => { item.incomplete = true; };

  if (typeof operation !== 'string' || retail == null || payout == null || (!sign && (retail || payout))) incomplete();
  if (sign && (retail || payout)) {
    item.realizationCents += sign * (retail ?? 0);
    addLine(item, 'realization', isSale ? 'К перечислению за продажи' :
      isReturn ? 'Удержано за возвраты' : 'Корректировки перечисления за товар', sign * payout);
  }
  if (isSale || isReturn) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || retail == null || retail < 0 || payout == null) {
      incomplete();
      item.salesIncomplete = true;
    } else if (isSale) {
      item.sales.cents += retail;
      item.sales.units += quantity;
    } else {
      item.returns += quantity;
    }
  }

  for (const [field, group, label] of expenses) {
    const cents = money(row[field]);
    if (cents == null) incomplete();
    const isAd = field === 'deduction' && promotion.test([operation, row.bonusTypeName].join(' '));
    addLine(item, isAd ? 'advertising' : group, isAd ? 'Продвижение WB по отчёту' : label, -cents);
  }
  for (const [field, label, direction] of loyalty) {
    const cents = money(row[field]);
    // У отдельных списаний нет типа документа. Знак корректировки уже есть в сумме.
    const signedCharge = !row.docTypeName && (
      (field === 'cashbackAmount' && (
        operation === 'Сумма баллов, удержанных в рамках акции "Баллы за отзывы"' ||
        operation === 'Сумма баллов, удержанных в рамках акции "Кешбэк за вайб"')) ||
      (field === 'cashbackCommissionChange' && operation === 'Стоимость участия в программе лояльности'));
    const factor = signedCharge ? 1 : sign;
    if (cents == null || (!factor && cents)) incomplete();
    addLine(item, field === 'cashbackDiscount' ? 'compensation' : 'other', label, factor * direction * cents);
  }
  const adjustment = money(row.additionalPayment);
  if (adjustment == null) incomplete();
  addLine(item, 'other', 'Корректировка вознаграждения WB', adjustment);
}

export function newWbAccrual() {
  return {amountCents:0, lines:{}, realizationCents:0, sales:{cents:0,units:0}, returns:0};
}

export function wbProductLinks(products) {
  const candidates = new Map();
  for (const product of products) {
    const code = String(product.code ?? '').split('_')[0];
    const nm = String(product.wb ?? '');
    if (!code || !/^\d+$/.test(nm)) continue;
    const matches = candidates.get(nm) ?? new Set();
    matches.add(code);
    candidates.set(nm, matches);
  }
  return new Map([...candidates].filter(([,codes]) => codes.size === 1).map(([nm,codes]) => [nm,[...codes][0]]));
}

export async function buildWbAccrualHistory(pool, project, from, to, history, products, showProfit) {
  const links = wbProductLinks(products);
  const owner = taxEntities.find(({wb}) => wb?.project === project);
  const dates = Object.entries(history.days).filter(([,day]) =>
    day.finance?.complete && [1, WB_ACCRUALS_VERSION].includes(day.finance.accrualsVersion));
  const months = [...new Set(dates.map(([day]) => day.slice(0,7)))];
  const taxByMonth = new Map(await Promise.all(months.map(async month => {
    const rates = await loadTaxSettings(pool, month);
    return [month, rates[owner?.id] ?? null];
  })));

  const days = {};
  const today = historyDay();
  for (const [day, data] of dates) {
    const taxSettings = taxByMonth.get(day.slice(0,7));
    const rate = ozonIncomeTaxSettings(taxSettings);
    const items = Object.create(null);
    const adComplete = data.advertising?.complete && data.advertising?.spendComplete;
    const financeItems = data.finance.items;
    const adItems = adComplete ? data.advertising.items : {};
    const notices = [];
    if (!adComplete) notices.push('Расходы на продвижение по карточкам за этот день пока не подтверждены.');
    if (data.finance.hasUnallocatedCharges) notices.push('Списания без привязки к карточке не входят в её начисления.');
    const recordedAdCodes = new Set(Object.entries(financeItems)
      .filter(([,item]) => item.accruals?.lines.advertising).map(([nm]) => links.get(nm)));
    for (const nm of new Set([...Object.keys(financeItems), ...Object.keys(adItems)])) {
      const code = links.get(nm);
      if (!code) continue;
      const source = payoutAccrual(financeItems[nm]?.accruals);
      // Если WB разнёс услугу на этот товар в финансовом отчёте, повторно её из статистики не берём.
      const spend = recordedAdCodes.has(code) ? 0 : adItems[nm]?.spendCents ?? 0;
      if (!source && spend <= 0) continue;
      const item = items[code] ??= newWbAccrual();
      if (source) {
        for (const [group, lines] of Object.entries(source.lines)) {
          for (const [title,cents] of Object.entries(lines)) addLine(item, group, title, cents);
        }
        item.realizationCents += source.realizationCents;
        item.sales.cents += source.sales.cents;
        item.sales.units += source.sales.units;
        item.returns += source.returns;
        item.incomplete ||= source.incomplete;
        item.salesIncomplete ||= source.salesIncomplete;
      }
      if (spend > 0) {
        addLine(item, 'advertising', 'Продвижение WB · расходы кампаний', -spend);
        item.advertisingEstimated = true;
      }
    }

    for (const item of Object.values(items)) {
      item.costUnits = item.salesIncomplete ? null : item.sales.units - item.returns;
      item.tax = !item.incomplete && rate && (item.sales.units || item.returns || item.realizationCents)
        ? estimateIncomeTax(item.realizationCents, 0, item.realizationCents, rate) : null;
      if (item.salesIncomplete) item.sales = null;
      else if (!item.sales.units) delete item.sales;
      item.accrualsEstimated = !!(item.advertisingEstimated || item.incomplete || !adComplete);
    }
    days[day] = {
      marketplace:'wb',items,taxSettings,notices,taxEstimated:true,
      preliminary:!isFrozenDay(day, today),incomplete:!adComplete,
    };
  }
  const result = {days,codes:[...new Set(links.values())]};
  return showProfit ? addOzonRnpProfit(pool, project, from, to, result, {signedCosts:true}) : result;
}

// В отчёте WB cashbackDiscount — справочная сумма, уже учтённая в forPay.
// Исключаем её до расчёта ЧП и до разделения на товары, кабинет и сверку.
export function payoutAccrual(accrual) {
  const title='Компенсация скидки по программе лояльности';
  const discount=accrual?.lines?.compensation?.[title];
  if (!Number.isSafeInteger(discount)) return accrual;
  const lines={...accrual.lines,compensation:{...accrual.lines.compensation}};
  delete lines.compensation[title];
  if (!Object.keys(lines.compensation).length) delete lines.compensation;
  return {...accrual,lines,amountCents:accrual.amountCents-discount};
}
