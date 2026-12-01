export const historyDay = (now = new Date()) => new Date(now.getTime() + 3 * 3600000).toISOString().slice(0, 10);
export const historyCutoff = (today = historyDay()) => new Date(Date.parse(today + 'T12:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
export const isFrozenDay = (day, today = historyDay()) => day < historyCutoff(today);

export function mergeDaily(previous = {}, incoming = {}, today = historyDay()) {
  const result = {...previous};
  for (const [day, value] of Object.entries(incoming || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (isFrozenDay(day, today) && Object.hasOwn(previous, day)) continue;
    if (value != null) result[day] = value;
  }
  return result;
}

export function mergeMetricSetting(key, previous, incoming, today = historyDay()) {
  if (!previous || !incoming || typeof incoming !== 'object') return incoming;
  if (key === 'ozAd' || key === 'ozSum') {
    const result = {...previous, ...incoming};
    const fields = key === 'ozAd' ? ['ad', 'dailyProducts', 'bySku', 'funnel'] : ['orders', 'dailyProducts', 'buyouts'];
    for (const field of fields) {
      const successful = key === 'ozAd'
        ? !incoming.partial && !incoming.errors?.length
        : field === 'buyouts' ? incoming.buyouts != null : incoming.ordersComplete ?? !incoming.errors?.length;
      const accepted = successful ? incoming[field] || {} : key === 'ozAd' ? Object.fromEntries(Object.entries(incoming[field] || {}).filter(([day]) => (field === 'funnel' ? incoming.funnelMeta : incoming.dayMeta)?.[day]?.complete)) : {};
      result[field] = mergeDaily(previous[field] || {}, accepted, today);
    }
    return result;
  }
  if (/^wb(Orders|Sales|OrdSum|AdSpend)$/.test(key)) {
    const result = {...previous};
    for (const [cell, value] of Object.entries(incoming)) {
      const day = cell.match(/:(\d{4}-\d{2}-\d{2})(?::|$)/)?.[1];
      if (day && isFrozenDay(day, today) && Object.hasOwn(previous, cell)) continue;
      if (value != null) result[cell] = value;
    }
    return result;
  }
  return incoming;
}
