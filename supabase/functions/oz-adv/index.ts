// Supabase Edge Function — Озон Performance (реклама): расход по дням.
// POST { clientId, clientSecret, sellerClientId, sellerApiKey, days } → { v, updatedAt, ad: { "YYYY-MM-DD": ₽ }, errors }
// Деплой: supabase functions deploy oz-adv --no-verify-jwt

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
const num = (x: unknown) => { const n = Number(String(x ?? "").replace(/\s/g, "").replace(",", ".")); return isFinite(n) ? n : 0; };
const BASE = "https://api-performance.ozon.ru";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { clientId, clientSecret, sellerClientId, sellerApiKey, days } = await req.json();
    if (!clientId || !clientSecret) return json({ error: "нужны Client-Id и Client-Secret Performance API" }, 400);
    const span = Math.min(Math.max(Number(days) || 30, 1), 60);
    const errors: string[] = [];
    const tr = await fetch(BASE + "/api/client/token", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: String(clientId).trim(), client_secret: String(clientSecret).trim(), grant_type: "client_credentials" }),
    });
    const tt = await tr.text(); let tj: Any = null; try { tj = JSON.parse(tt); } catch { /* */ }
    if (!tr.ok || !tj?.access_token) return json({ error: `Озон Performance: токен не выдан (${tr.status}) ${String(tj?.error_description || tj?.message || tt).slice(0, 120)}` }, 502);
    const H = { Authorization: "Bearer " + tj.access_token, Accept: "application/json" };
    const get = async (path: string) => {
      const r = await fetch(BASE + path, { headers: H }); const t = await r.text(); let j: Any = null; try { j = JSON.parse(t); } catch { /* */ }
      if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status}: ${String(j?.message || j?.error || t).slice(0, 120)}`);
      return j;
    };
    const to = new Date(), from = new Date(Date.now() - span * 864e5);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const daily = await get(`/api/client/statistics/daily/json?dateFrom=${ymd(from)}&dateTo=${ymd(to)}`);
    const campaignList = await get("/api/client/campaign");
    const types = new Map((campaignList.list || []).map((c: Any) => [String(c.id), c.advObjectType]));
    const active = [...new Set<string>((daily.rows || []).filter((r: Any) => num(r.moneySpent) > 0).map((r: Any) => String(r.id)))];
    const ids = active.filter(id => types.get(id) === "SKU");
    const unsupported = active.filter(id => types.get(id) !== "SKU");
    if (unsupported.length) errors.push(`${unsupported.length} кампаний другого типа пока не детализированы по товарам`);
    const post = async (path: string, body: unknown) => {
      const r = await fetch(BASE + path, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error("Ozon Performance " + r.status); return r.json();
    };
    const bySku: Record<string, Record<string, number>> = {};
    for (let i = 0; i < ids.length; i += 10) {
      try {
        const request = await post("/api/client/statistics/json", { campaigns: ids.slice(i, i + 10), dateFrom: ymd(from), dateTo: ymd(to), groupBy: "DATE" });
        if (!request.UUID) throw new Error("Нет UUID рекламного отчёта");
        let ready = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const status = await get("/api/client/statistics/" + request.UUID);
          if (status.state === "ERROR") throw new Error("Ошибка формирования рекламного отчёта");
          if (status.state === "OK") { ready = true; break; }
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
        if (!ready) throw new Error("Рекламный отчёт ещё формируется");
        const report = await get("/api/client/statistics/report?UUID=" + encodeURIComponent(request.UUID));
        for (const campaign of Object.values(report) as Any[]) for (const row of campaign.report?.rows || []) {
          const parts = String(row.date || "").split('.'); const day = parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : String(row.date).slice(0, 10);
          if (!row.sku || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
          const values = bySku[day] || (bySku[day] = {}); values[row.sku] = (values[row.sku] || 0) + num(row.moneySpent);
        }
      } catch (e) { errors.push((e as Error).message); }
    }
    if (!sellerClientId || !sellerApiKey) throw new Error("Для сопоставления SKU нужны ключи Seller API");
    const skus = [...new Set(Object.values(bySku).flatMap(day => Object.keys(day)))];
    const skuCode: Record<string, string> = {};
    for (let i = 0; i < skus.length; i += 100) {
      const r = await fetch("https://api-seller.ozon.ru/v3/product/info/list", { method: "POST", headers: { "Client-Id": String(sellerClientId), "Api-Key": String(sellerApiKey), "Content-Type": "application/json" }, body: JSON.stringify({ sku: skus.slice(i, i + 100) }) });
      if (!r.ok) throw new Error("Не удалось сопоставить рекламные SKU: " + r.status);
      const info = await r.json();
      for (const item of info.items || []) { const code = String(item.offer_id || "").split('_')[0]; if (!code) continue; if (item.sku) skuCode[item.sku] = code; for (const source of item.sources || []) if (source.sku) skuCode[source.sku] = code; }
    }
    const dailyProducts: Record<string, Record<string, number>> = {}, ad: Record<string, number> = {};
    let unmapped = 0;
    for (const [day, values] of Object.entries(bySku)) for (const [sku, spend] of Object.entries(values)) {
      const code = skuCode[sku]; if (!code) { unmapped += spend; continue; }
      const products = dailyProducts[day] || (dailyProducts[day] = {}); products[code] = (products[code] || 0) + spend;
    }
    for (const row of daily.rows || []) ad[row.date] = (ad[row.date] || 0) + num(row.moneySpent);
    if (unmapped) errors.push("Не сопоставлено расходов по SKU: " + unmapped.toFixed(2) + " ₽");
    return json({ v: 2, updatedAt: new Date().toISOString(), ad, dailyProducts, bySku, errors, partial: errors.length > 0, campaigns: ids.length });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
