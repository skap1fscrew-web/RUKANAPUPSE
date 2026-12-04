import {moneyCents} from './logistics-history.mjs';

export function salesWithCoinvestment(commission, realizationCents) {
  try {
    const sale = moneyCents(commission.sale_price);
    const coinvestment = moneyCents(commission.coinvestment);
    const bonus = moneyCents(commission.bonus);
    return sale + coinvestment + bonus === realizationCents ? sale + coinvestment : null;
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
  const salesCents = item.salesWithCoinvestmentCents;
  const compensationCents = sum(item.lines.compensation);
  const realizationCents = sum(item.lines.realization);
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
