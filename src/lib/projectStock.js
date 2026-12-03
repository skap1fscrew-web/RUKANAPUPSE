export const OWN_WAREHOUSES=Object.freeze({
  droprise:Object.freeze({id:'c77ced7f-5a34-11ed-0a80-09e60001cf68',name:'НАШ СКЛАД / Электроника'}),
  melori:Object.freeze({id:'bbe5af03-3f62-11ef-0a80-0c8d000a772e',name:'НАШ СКЛАД / Одежда'}),
});

export function scopedMsStock(data,project){
  const store=OWN_WAREHOUSES[project];
  return store&&data?.v===3&&data.project===project&&data.storeId===store.id&&Array.isArray(data.items)?data:null;
}

const baseCode = value => String(value ?? '').trim().split('_')[0];
const count = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const ownValue = (items, key) => items && Object.hasOwn(items, key) ? items[key] : undefined;
const sum = values => {
  const known = values.filter(value => value != null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
};

export function cardStockSources({product, msData, ozData, wbData, ymData, project, now = Date.now()}) {
  const rawCode = String(product.code ?? '').trim(), code = baseCode(rawCode);
  const scoped = scopedMsStock(msData, project);
  const fresh = (at, minutes) => {
    const age = now - Date.parse(at);
    return age >= -60_000 && age <= minutes * 60_000;
  };
  const msRows = code && fresh(scoped?.updatedAt, 60)
    ? scoped.items.filter(row => baseCode(row.code) === code)
    : [];
  const own = msRows.length && msRows.every(row => count(row.stock) != null)
    ? sum(msRows.map(row => row.stock))
    : null;

  const wbId = String(product.wb ?? '').trim();
  const wbCount = (report, field, byCode) => {
    if ((!code && !wbId) || !report || wbData.v !== 2 || !fresh(wbData.updatedAt, 30)) return null;
    const row = ownValue(byCode, code) ?? ownValue(report, rawCode) ?? ownValue(report, wbId);
    return row == null ? 0 : count(row[field]);
  };
  const ozCount = (field, codes) =>
    code && ozData?.stockCoverage?.[field] && codes && fresh(ozData.stockSnapshotAt, 30)
      ? count(ownValue(codes, code) ?? 0)
      : null;
  const ym = project === 'droprise' && rawCode && ymData?.code === rawCode && fresh(ymData.updatedAt, 20) ? ymData : null;
  const markets = [
    {key: 'wb', name: 'Wildberries', color: '#73457E', updatedAt: wbData?.updatedAt,
      stock: wbCount(wbData?.items, 'st', wbData?.stockByCode),
      to: wbCount(wbData?.transit?.items, 'to', wbData?.transit?.byCode),
      from: wbCount(wbData?.transit?.items, 'from', wbData?.transit?.byCode)},
    {key: 'ozon', name: 'Ozon', color: '#4A7DB8', updatedAt: ozData?.stockSnapshotAt,
      stock: ozCount('stock', ozData?.stockOnHand),
      to: ozCount('to', ozData?.way?.to?.codes),
      from: ozCount('from', ozData?.way?.from?.codes)},
    {key: 'ym', name: 'Яндекс Маркет', color: '#EADA7D', updatedAt: ym?.updatedAt,
      stock: count(ym?.stock), to: count(ym?.to), from: count(ym?.from)},
  ];
  const marketStocks = sum(markets.map(row => row.stock));
  const to = sum(markets.map(row => row.to));
  const from = sum(markets.map(row => row.from));
  return {
    msRows, own, markets, marketStocks, to, from,
    stock: sum([own, marketStocks]),
    total: sum([own, marketStocks, to, from]),
    complete: own != null && markets.every(row => [row.stock, row.to, row.from].every(value => value != null)),
  };
}
