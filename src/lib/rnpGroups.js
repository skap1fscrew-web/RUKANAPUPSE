export function shiftRnpDay(day, offset) {
  return new Date(Date.parse(`${day}T12:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
}

export const groupNumber = (value, digits = 0) => value.toLocaleString('ru-RU', {maximumFractionDigits: digits});
const known = Number.isFinite;

// В карточках, созданных до импорта WB, номер может быть пустым.
// Используем точное соответствие кода из каталога текущего проекта, без записи в карточку.
export function wbStockLookup(products, catalogue) {
  const ids = new Map(), owners = new Map();
  function record(map, key, value) {
    map.set(key, map.has(key) && map.get(key) !== value ? null : value);
  }
  for (const product of products || []) {
    if (!product || product.deletedAt) continue;
    const nm = String(product.wb ?? '').trim();
    if (nm) record(owners, nm, String(product.code ?? '').trim());
  }
  for (const card of Array.isArray(catalogue) ? catalogue : []) {
    const code = String(card?.code ?? '').trim();
    const nm = String(card?.wb ?? '').trim();
    if (!code || !/^\d+$/.test(nm)) continue;
    record(owners, nm, code);
    record(ids, code, nm);
  }
  return product => {
    const manual = String(product.wb ?? '').trim();
    if (manual) return manual;
    const code = String(product.code ?? '').trim();
    const nm = ids.get(code);
    return nm && owners.get(nm) === code ? nm : '';
  };
}

function stockNumber(value) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  return known(value) ? value : null;
}

// Для строки РНП и её сортировки. Запас в днях по-прежнему требует оба источника.
export function stockDisplay(own, market) {
  const warehouse = stockNumber(own);
  const platform = stockNumber(market);
  const partial = (warehouse == null) !== (platform == null);
  const value = warehouse == null ? platform : platform == null ? warehouse : warehouse + platform;
  return {value, partial, warehouse, platform};
}

export function sortRnpProducts(products, sort, valueFor) {
  if (!sort) return products;
  const direction = sort === 'stock' ? -1 : 1;
  return products.map(product => ({product, value: valueFor(product)}))
    .sort((a, b) => {
      if (!known(a.value) || !known(b.value)) return Number(known(b.value)) - Number(known(a.value));
      return direction * (a.value - b.value);
    })
    .map(entry => entry.product);
}

// A gap or a range of variant prices cannot prove that the price stayed the same.
export function unchangedPriceDays(snapshots, key, day, firstDay) {
  if (!key) return null;
  const priceOn = date => {
    const price = snapshots[date]?.items?.[key];
    return price?.min > 0 && price.min === price.max ? price.min : null;
  };
  const price = priceOn(day);
  if (price == null) return null;
  let age = 0;
  let date = shiftRnpDay(day, -1);
  for (; date >= firstDay && priceOn(date) === price; date = shiftRnpDay(date, -1)) age++;
  return {days: age, exact: date >= firstDay && priceOn(date) != null};
}

export function groupMetrics({own, marketplaceStock, orders, sums, spend, roi, age}) {
  const stock = known(own) && known(marketplaceStock) && own >= 0 && marketplaceStock >= 0
    ? own + marketplaceStock : null;
  const units = orders.every(known) ? orders.reduce((a, b) => a + b, 0) : null;
  const cover = stock != null && units > 0 ? 7 * stock / units : null;
  const revenue = sums.every(known) ? sums.reduce((a, b) => a + b, 0) : null;
  const drr = revenue > 0 && spend.every(known) ? spend.reduce((a, b) => a + b, 0) / revenue * 100 : null;
  return {stock, units, cover, drr, roi: known(roi) ? roi : null, age: age?.days ?? null, ageExact: age?.exact ?? false};
}

export const RNP_GROUP_METRICS = {
  roi: {label: 'ROI прогноз, %', suffix: '%', digits: 1},
  stock: {label: 'Остаток, шт.', suffix: ' шт.'},
  age: {label: 'Дней без смены цены', suffix: ' дн.'},
  cover: {label: 'Запас, дней', suffix: ' дн.'},
  drr: {label: 'ДРРвз за 7 дней, %', suffix: '%', digits: 1},
};

export function validCustomGroup(value) {
  return value && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 40
    && Object.hasOwn(RNP_GROUP_METRICS, value.metric) && ['lt', 'gt'].includes(value.operator)
    && Number.isFinite(value.limit);
}

export const RNP_ABC_PREFIX = 'rnpAbc:';
export const rnpAbcKey = (marketplace, productId) => RNP_ABC_PREFIX + marketplace + ':' + productId;

export function makeRnpGroups(products, metrics, marketplace, custom, abcSettings = {}) {
  const all = {id: 'all', label: 'Все товары', ids: products.map(p => p.id), reasons: new Map()};
  const linked = products.filter(p => metrics.get(p.id)?.linked);
  const definitions = [
    {id: 'abc', label: 'Категория A', rule: 'На выбранной площадке', value: p => abcSettings[rnpAbcKey(marketplace, p.id)] || null, match: value => value === 'A', reason: () => 'ABC · категория A'},
    {id: 'price', label: 'Давно не меняли цену', rule: 'Цена продавца без изменений 21+ день', metric: 'age', value: (_, m) => m.ageExact || m.age >= 21 ? m.age : null, match: n => n >= 21, order: -1, unavailable: marketplace === 'ym' ? 'Нет истории снимков цен ЯМ' : undefined},
    {id: 'ads', label: 'Высокий ДРР', rule: 'ДРРвз выше 10% за 7 дней', metric: 'drr', match: n => n > 10, order: -1, unavailable: marketplace === 'ym' ? 'Реклама ЯМ не разделена по ИП' : undefined},
    {id: 'noorders', label: 'Нет заказов', rule: '0 заказов за 7 дней · есть остаток', value: (_, m) => m.stock == null || m.units == null ? null : m.units === 0 && m.stock > 0, match: Boolean, reason: () => '0 заказов за 7 дней'},
  ];
  if (validCustomGroup(custom)) {
    const {metric, name, operator, limit} = custom;
    const below = operator === 'lt';
    definitions.push({id: 'custom', label: name, metric,
      rule: `${RNP_GROUP_METRICS[metric].label} ${below ? '<' : '>'} ${groupNumber(limit, 2)}`,
      value: (_, m) => {
        if (metric !== 'age' || m.ageExact || m.age == null) return m[metric];
        return (below ? m.age >= limit : m.age > limit) ? m.age : null;
      },
      match: n => below ? n < limit : n > limit, order: below ? 1 : -1,
      unavailable: marketplace === 'ym' && ['age', 'drr'].includes(metric) ? 'На ЯМ нет данных для этого условия' : undefined});
  }
  return [all, ...definitions.map(definition => {
    const {metric, order, unavailable} = definition;
    const candidates = definition.id === 'abc' ? products : linked;
    const values = candidates.map(p => ({id: p.id, value: definition.value ? definition.value(p, metrics.get(p.id)) : metrics.get(p.id)[metric]}));
    const matches = unavailable ? [] : values.filter(({value}) => value != null && definition.match(value));
    if (order) matches.sort((a, b) => order * (a.value - b.value));
    const reasons = new Map(matches.map(({id, value}) => {
      if (definition.reason) return [id, definition.reason(value)];
      const spec = RNP_GROUP_METRICS[metric];
      const prefix = {roi: 'ROI ', stock: 'Остаток ', age: 'Без смены цены ≥ ', cover: 'Запас ', drr: 'ДРРвз '}[metric];
      return [id, `${prefix}${groupNumber(value, spec.digits)}${spec.suffix}`];
    }));
    const unknown = unavailable ? candidates.length : values.filter(({value}) => value == null).length;
    return {...definition, ids: matches.map(({id}) => id), unknown, reasons};
  })];
}
