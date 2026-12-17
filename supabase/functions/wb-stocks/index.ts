// Supabase Edge Function — товары «в пути» (WB Seller Analytics API, отчёт по остаткам).
// POST { apiKey } → { v: 2, updatedAt, items: { "артикул": {to, from, toSum, fromSum, st, stSum}, "nmId": {...} } }
// st / stSum — текущие остатки на складах WB (stockCount / stockSum).
// to / from — штуки «в пути к клиенту» / «в пути от клиента» (toClientCount / fromClientCount).
// Суммы = штуки × цена товара (среднее currentPrice.minPrice/maxPrice) — оценка по цене продавца.
// WB: POST https://seller-analytics-api.wildberries.ru/api/v2/stocks-report/products/products (токен с доступом к «Аналитике»).
// Старый метод statistics /supplier/stocks WB отключил.
// Деплой: supabase functions deploy wb-stocks --no-verify-jwt

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Any = any;

type Counts = { to: number; from: number; toSum: number; fromSum: number; st: number; stSum: number };
type Report = Record<string, Counts>;
const emptyCounts = (): Counts => ({ to: 0, from: 0, toSum: 0, fromSum: 0, st: 0, stSum: 0 });

async function collectReport(apiKey: string, today: string, stockType: "wb" | "") {
  const items: Report = Object.create(null);
  const byCode: Report = Object.create(null);
  const seen = new Set<string>();
  const limit = 1000;
  for (let offset = 0; offset < 10000; offset += limit) {
    const r = await fetch("https://seller-analytics-api.wildberries.ru/api/v2/stocks-report/products/products", {
      method: "POST",
      headers: { Authorization: apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPeriod: { start: today, end: today },
        stockType,
        skipDeletedNm: true,
        orderBy: { field: "stockCount", mode: "desc" },
        availabilityFilters: [],
        limit,
        offset,
      }),
    });
    if (!r.ok) throw new Error(`WB ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j: Any = await r.json();
    const rows: Any[] = j?.data?.items ?? j?.data;
    if (!Array.isArray(rows)) throw new Error("WB: неполный ответ остатков");
    for (const x of rows) {
      const id = String(x.nmID ?? "");
      if (!id || seen.has(id)) throw new Error("WB: повтор или отсутствие артикула");
      seen.add(id);
      const m = x.metrics || {};
      const { toClientCount: to, fromClientCount: from, stockCount: st } = m;
      if (![to, from, st].every(Number.isFinite)) throw new Error("WB: неполные данные остатков");
      if (!to && !from && !st) continue;
      const cp = m.currentPrice || {};
      const price = ((Number(cp.minPrice) || 0) + (Number(cp.maxPrice) || Number(cp.minPrice) || 0)) / 2;
      const stSum = Number(m.stockSum) || Math.round(st * price);
      const add = (o: Counts) => {
        o.to += to; o.from += from; o.toSum += Math.round(to * price); o.fromSum += Math.round(from * price);
        o.st += st; o.stSum += stSum;
      };
      const vendorCode = String(x.vendorCode ?? "").trim();
      for (const key of new Set([vendorCode, id])) if (key) add(items[key] ??= emptyCounts());
      const code = vendorCode.split("_")[0];
      if (code) add(byCode[code] ??= emptyCounts());
    }
    if (rows.length < limit) return { items, byCode };
  }
  throw new Error("WB: неполная выгрузка остатков");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { apiKey, transitOnly } = await req.json();
    if (!apiKey) return json({ error: "нужен apiKey" }, 400);
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // по Москве
    if (transitOnly === true) {
      const transit = await collectReport(apiKey, today, "");
      return json({ v: 2, updatedAt: new Date().toISOString(), transit });
    }
    const { items, byCode } = await collectReport(apiKey, today, "wb");
    // В пути учитываем обе схемы. Склад продавца берём отдельно из МойСклад.
    const allStocks = await collectReport(apiKey, today, "").catch(() => null);
    return json({
      v: 2, updatedAt: new Date().toISOString(), items, stockByCode: byCode,
      transit: allStocks && { byCode: allStocks.byCode, items: allStocks.items },
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
