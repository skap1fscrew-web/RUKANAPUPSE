export const taxEntities = [
  {id:'moskvin', name:'ИП Москвин Андрей', marketplaces:'Дропрайс · Ozon, Яндекс Маркет', ozon:{project:'droprise',accountId:'738786'}},
  {id:'kapitin', name:'ИП Капитин Сергей', marketplaces:'Дропрайс · Wildberries', wb:{project:'droprise'}},
  {id:'chatova', name:'ИП Чатова Наталия', marketplaces:'Мелори · Wildberries, Ozon, Яндекс Маркет', ozon:{project:'melori',accountId:'2175209'}, wb:{project:'melori'}},
];

export const taxRegimes = {
  'usn-income':'УСН «Доходы»',
  'usn-profit':'УСН «Доходы минус расходы»',
  'ausn-income':'АУСН «Доходы»',
  'ausn-profit':'АУСН «Доходы минус расходы»',
  osno:'ОСНО',
};

export const validTaxMonth = month => typeof month === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month);

export function validTaxRate(value) {
  if (!value || !Object.hasOwn(taxRegimes,value.regime)) return false;
  const {regime,rate,vatRate} = value;
  return [rate,vatRate].every(rate => typeof rate === 'number' && rate >= 0 && rate <= 100) &&
    (!regime.startsWith('ausn-') || vatRate === 0);
}
