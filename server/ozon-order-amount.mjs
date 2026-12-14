// Общая проверка для фоновой дозагрузки и сводки. sumCents — цена покупателя.
export function sellerAmount(item,metric) {
  if (Object.hasOwn(item,"sellerSumCents")) return item.sellerSumCents;
  if (metric?.orders !== item.units || !Number.isFinite(metric.orderSum) || metric.orderSum <= 0) return null;
  return Math.round(metric.orderSum*100);
}
