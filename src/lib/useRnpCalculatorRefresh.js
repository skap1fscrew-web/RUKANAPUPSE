import { useEffect, useRef, useState } from "react";
import { calculatorTariffPrice, loadCalculatorCommission } from "./calculatorCommission";

const contextEndpoint = { ozon: "ozon", wb: "wb", ym: "yandex" };

export function useRnpCalculatorRefresh({ marketplace, project, code, fields, calculator, enabled, autoLoad }) {
  const [loadingMessage, setLoadingMessage] = useState("");
  const [result, setResult] = useState(null);
  const request = useRef(null);

  useEffect(() => {
    setLoadingMessage("");
    setResult(null);
    if (enabled && autoLoad) refresh(true);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [project, marketplace, code, enabled, autoLoad]);

  async function refresh(automatic = false) {
    if (!enabled || !code || request.current) return;
    const before = calculator.savedValues();
    // При открытии обновляем только незаполненные поля и значения из РНП.
    const commissionOnly = automatic && autoLoad === "commission";
    const pending = Object.entries(fields).filter(([field, metric]) =>
      (!commissionOnly || metric === "commission") &&
      (!automatic || !before[field]?.trim() || calculator.sources[field]));
    if (!pending.length) return;
    const controller = new AbortController();
    request.current = controller;
    setLoadingMessage(commissionOnly ? "Загрузка тарифа FBS WB…" : "Загрузка данных РНП…");
    setResult(null);
    try {
      const params = { project, code };
      const signal = controller.signal;
      const query = new URLSearchParams(params);
      if (commissionOnly) query.set("only", "commission");
      const contextRequest = fetch(`/api/${contextEndpoint[marketplace]}-calculator-context?${query}`, {
        credentials: "include", signal,
      }).then(response => {
        if (!response.ok) throw new Error("Не удалось обновить данные РНП");
        return response.json();
      });
      const yandexPrice = data => {
        const current = calculator.savedValues();
        if (pending.some(([field]) => field === "priceYm") && before.priceYm === current.priceYm && Number.isFinite(data?.price?.value)) {
          return Math.round(data.price.value * 100) / 100;
        }
        return calculatorTariffPrice(current.priceYm ?? calculator.draft.priceYm);
      };
      const commissionRequest = marketplace === "ozon"
        ? loadCalculatorCommission("ozon", { ...params, signal })
        : marketplace === "ym"
          ? contextRequest.catch(() => null).then(async data => {
            if (signal.aborted) return null;
            const price = yandexPrice(data);
            const tariff = await loadCalculatorCommission("ym", { ...params, price, signal });
            return { ...tariff, price };
          })
          : null;
      const [context, tariff] = await Promise.allSettled([contextRequest, commissionRequest]);
      if (signal.aborted) return;

      const data = context.status === "fulfilled" ? context.value : {};
      const commission = marketplace === "wb"
        ? data?.commission
        : tariff.status === "fulfilled" ? tariff.value : { reason: "Не удалось получить комиссию" };
      const current = calculator.savedValues();
      const values = {};
      const sources = {};
      for (const [field, metric] of pending) {
        const entry = metric === "commission" ? commission : data?.[metric];
        if (!Number.isFinite(entry?.value) || before[field] !== current[field]) continue;
        if (metric === "commission" && marketplace === "ym" && entry.price !== yandexPrice(data)) continue;
        values[field] = String(Math.round(entry.value * 100) / 100);
        sources[field] = metric === "commission" ? entry : { ...entry, from: data.from, to: data.to };
      }

      const count = Object.keys(values).length;
      const total = pending.length;
      if (count) calculator.apply(values, sources);
      const commissionHint = Number.isFinite(commission?.value) || !pending.some(([, metric]) => metric === "commission") ? "" : commission?.reason || "Комиссия недоступна";
      const message = commissionOnly ? commissionHint : count === total ? (automatic ? "" : "Данные РНП обновлены") :
        count ? `Из РНП обновлено ${count} из ${total} полей` :
          context.status === "rejected" ? "Не удалось обновить данные РНП" : "Нет данных для обновления";
      const hints = Object.values(fields).filter(metric => metric !== "commission").map(metric => data?.[metric]?.reason).filter(Boolean);
      if (commissionHint) hints.push(commissionHint);
      if (data?.price?.value == null && data?.price?.min < data?.price?.max) {
        const { min, max } = data.price;
        hints.push(`У вариантов разные цены до СПП (${min.toLocaleString("ru-RU")}–${max.toLocaleString("ru-RU")} ₽)`);
      }
      setResult({ message, hint: hints.join(" · "), commissionHint });
    } catch {
      if (!controller.signal.aborted) setResult({ message: "Не удалось обновить данные РНП" });
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoadingMessage("");
    }
  }

  return enabled ? { refresh: () => refresh(), loading: Boolean(loadingMessage), loadingMessage, ...result, disabled: !code } : undefined;
}
