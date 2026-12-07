import {moneyCents} from './logistics-history.mjs';

export const ozonUsesSeparateBonus = commission => commission.sale_commission == null && commission.commission != null;

export function salesWithCoinvestment(commission, realizationCents) {
  try {
    const sale = moneyCents(commission.sale_price);
    const coinvestment = moneyCents(commission.coinvestment);
    const withCoinvestment = sale + coinvestment;
    // В новом формате sale_amount уже исключает баллы, которые Ozon начисляет отдельно.
    const includedBonus = ozonUsesSeparateBonus(commission) ? 0 : moneyCents(commission.bonus);
    return withCoinvestment + includedBonus === realizationCents ? withCoinvestment : null;
  } catch (error) {
    if (!String(error.message).startsWith('LOGISTICS_')) throw error;
    return null;
  }
}

export function ozonIncomeTaxSettings(value) {
  if (!value || !['usn-income','ausn-income'].includes(value.regime)) return null;
  const {regime, rate, vatRate} = value;
  if (![rate,vatRate].every(rate => typeof rate === 'number' && rate >= 0 && rate <= 100)) return null;
  if (regime === 'ausn-income' && vatRate !== 0) return null;
  return {regime,rate,vatRate};
}

const signedRound = value => Math.sign(value) * Math.round(Math.abs(value));
const sum = lines => Object.values(lines ?? {}).reduce((total, cents) => total + cents, 0);

export function ozonIncomeTax(item, settings) {
  if (!settings || !Number.isSafeInteger(item.salesWithCoinvestmentCents)) return null;
  return estimateIncomeTax(item.salesWithCoinvestmentCents, sum(item.lines.compensation), sum(item.lines.realization), settings);
}

export function estimateIncomeTax(salesCents, compensationCents, realizationCents, settings) {
  const incomeCents = salesCents + compensationCents;
  const vatCents = signedRound(incomeCents * settings.vatRate / (100 + settings.vatRate));
  const baseCents = incomeCents - vatCents;
  const incomeTaxCents = signedRound(baseCents * settings.rate / 100);
  const totalCents = vatCents + incomeTaxCents;
  return {
    salesCents, compensationCents, realizationCents, vatCents, baseCents, incomeTaxCents, totalCents,
    share:realizationCents > 0 ? totalCents / realizationCents : null,
  };
}
