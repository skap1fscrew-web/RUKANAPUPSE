const tariffEndpoints = { ozon: "ozon-fbo", ym: "yandex" };

export function calculatorTariffPrice(value) {
  return Number(String(value ?? "").replace(/\s/g, "").replace(",", "."));
}

export async function loadCalculatorCommission(marketplace, { project, code, price, signal }) {
  const params = new URLSearchParams({ project, code });
  if (marketplace === "ym") {
    if (!(price > 0) || !Number.isFinite(price)) return { reason: "Для тарифа ЯМ нужна цена товара" };
    params.set("price", String(price));
  }
  const response = await fetch(`/api/${tariffEndpoints[marketplace]}-commission?${params}`, {
    credentials: "include", signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) return { reason: data?.error || "Не удалось получить комиссию" };

  if (Number.isFinite(data?.percent) && data.percent >= 0 && data.percent <= 100) {
    return {
      value: data.percent,
      day: data.updatedAt?.slice(0, 10),
      label: marketplace === "ozon" ? "Тариф FBO Ozon" : "Тариф FBY Яндекс Маркета",
    };
  }
  return {
    reason: marketplace === "ozon" && data?.rates?.length > 1
      ? "У вариантов Ozon разные комиссии FBO"
      : "Комиссия недоступна",
  };
}
