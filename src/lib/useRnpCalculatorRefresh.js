import { useEffect, useRef, useState } from "react";

const contextEndpoint = { ozon: "ozon", wb: "wb", ym: "yandex" };

export function useRnpCalculatorRefresh({ marketplace, project, code, fields, calculator, enabled }) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const request = useRef(null);

  useEffect(() => {
    setLoading(false);
    setResult(null);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [project, marketplace, code]);

  async function refresh() {
    if (!enabled || !code || request.current) return;
    const controller = new AbortController();
    const before = calculator.savedValues();
    request.current = controller;
    setLoading(true);
    setResult(null);
    try {
      const query = new URLSearchParams({ project, code });
      const response = await fetch(`/api/${contextEndpoint[marketplace]}-calculator-context?${query}`, {
        credentials: "include", signal: controller.signal,
      });
      if (!response.ok) throw new Error("Не удалось обновить данные РНП");
      const data = await response.json();
      if (controller.signal.aborted) return;

      const current = calculator.savedValues();
      const values = {};
      const sources = {};
      for (const [field, metric] of Object.entries(fields)) {
        const entry = data?.[metric];
        if (!Number.isFinite(entry?.value) || before[field] !== current[field]) continue;
        values[field] = String(Math.round(entry.value * 100) / 100);
        sources[field] = { ...entry, from: data.from, to: data.to };
      }

      const count = Object.keys(values).length;
      const total = Object.keys(fields).length;
      if (count) calculator.apply(values, sources);
      const message = count === total ? "Данные РНП обновлены" :
        count ? `Из РНП обновлено ${count} из ${total} полей` : "Нет данных для обновления";
      const hints = Object.values(fields).map(metric => data?.[metric]?.reason).filter(Boolean);
      if (data?.price?.value == null && data?.price?.min < data?.price?.max) {
        const { min, max } = data.price;
        hints.push(`У вариантов разные цены до СПП (${min.toLocaleString("ru-RU")}–${max.toLocaleString("ru-RU")} ₽)`);
      }
      setResult({ message, hint: hints.join(" · ") });
    } catch {
      if (!controller.signal.aborted) setResult({ message: "Не удалось обновить данные РНП" });
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return enabled ? { refresh, loading, ...result, disabled: !code } : undefined;
}
