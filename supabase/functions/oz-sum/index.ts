// Supabase Edge Function — Озон: заказы по дням, «в пути», остатки (Seller API).
// POST { clientId, apiKey, days } → { v, updatedAt, orders, way, stock, errors, retStatuses }
// Деплой: supabase functions deploy oz-sum --no-verify-jwt

import { aggregateBuyouts } from "./buyouts";
import { collectStocks } from "../../../server/stock-history.mjs";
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
const dayMsk = (iso: string) => new Date(Date.parse(iso) + 3 * 3600e3).toISOString().slice(0, 10);
// цена бывает числом, строкой или объектом { amount, currency }
const pr = (x: Any) => num(x && typeof x === "object" ? (x.amount ?? x.price ?? x.value) : x);
// артикул товара из offer_id: «06186_L» → «06186»
const codeOf = (offer: unknown) => String(offer ?? "").trim().split("_")[0];

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { clientId, apiKey, days, includeBuyouts = true } = await req.json();
    if (!clientId || !apiKey) return json({ error: "нужны Client-Id и Api-Key Озона" }, 400);
    const span = Math.min(Math.max(Number(days) || 7, 1), 7);
    const H = { "Client-Id": String(clientId).trim(), "Api-Key": String(apiKey).trim(), "Content-Type": "application/json" };
    const errors: string[] = [];
    const notes: string[] = [];
    const dbg: Record<string, unknown> = {};
    const post = async (path: string, body: unknown): Promise<Any> => {
      let r = await fetch("https://api-seller.ozon.ru" + path, { method: "POST", headers: H, body: JSON.stringify(body) });
      for (let retry = 0; r.status === 429 && retry < 3; retry++) {
        const wait = Math.max(2000, Math.min(60000, Number(r.headers.get("Retry-After") || 60) * 1000));
        await new Promise(resolve => setTimeout(resolve, wait));
        r = await fetch("https://api-seller.ozon.ru" + path, { method: "POST", headers: H, body: JSON.stringify(body) });
      }
      const t = await r.text(); let j: Any = null; try { j = JSON.parse(t); } catch { /* */ }
      if (!r.ok) throw new Error(`${path} ${r.status}: ${String((j && (j.message || j.error)) || t).slice(0, 140)}`);
      return j;
    };
    const nowIso = new Date().toISOString();
    const sinceOf = (d: number) => new Date(Date.parse(nowIso) - d * 864e5).toISOString();

    // ---- отправления FBO: v3 с курсором (за 90 дней одним списком) ----
    const fbo: Any[] = [];
    try {
      let cursor = "";
      for (let i = 0; i < 150; i++) {
        const body: Any = { dir: "DESC", filter: { since: sinceOf(90), to: nowIso }, limit: 100, with: { analytics_data: false, financial_data: false } };
        if (cursor) body.cursor = cursor;
        const j = await post("/v3/posting/fbo/list", body);
        const arr: Any[] = j?.postings || j?.result?.postings || j?.result;
        if (!Array.isArray(arr)) throw new Error("FBO: неполный ответ отправлений");
        fbo.push(...arr);
        if (!(j?.has_next ?? j?.result?.has_next)) break;
        const next = j?.cursor || j?.result?.cursor;
        if (!next || next === cursor || !arr.length || i === 149) throw new Error("FBO: неполная выгрузка отправлений");
        cursor = next;
      }
    } catch (e) { errors.push((e as Error).message); }
    dbg.fboTotal = fbo.length;
    const fbs: Any[] = [];
    try {
      // Небольшие интервалы позволяют не упереться в предел offset.
      for (let window = 0; window < 3; window++) {
        const from = sinceOf((window + 1) * 30), to = window === 0 ? nowIso : sinceOf(window * 30);
        let complete = false, cursor = "";
        for (let page = 0; page < 200; page++) {
          const result = await post("/v4/posting/fbs/list", { dir: "ASC", filter: { since: from, to }, limit: 100, ...(cursor ? { cursor } : {}), with: { analytics_data: false, financial_data: false } });
          const rows = result.result?.postings || result.postings;
          if (!Array.isArray(rows)) throw new Error("FBS: неполный ответ отправлений");
          fbs.push(...rows);
          if (!(result.result?.has_next ?? result.has_next ?? false)) { complete = true; break; }
          const next = result.result?.cursor || result.cursor;
          if (!next || next === cursor) throw new Error("FBS: некорректный курсор следующей страницы");
          cursor = next;
        }
        if (!complete) throw new Error("FBS: достигнут предел выгрузки, данные неполные");
      }
    } catch (e) { errors.push((e as Error).message); }
    dbg.fbsTotal = fbs.length;
    const ordersComplete = errors.length === 0;

    type Bag = { n: number; sum: number; items: Record<string, { n: number; sum: number }>; codes: Record<string, number> };
    const bag = (): Bag => ({ n: 0, sum: 0, items: {}, codes: {} });
    const orders: Record<string, { n: number; sum: number; p: Record<string, number> }> = {};
    const dailyProducts: Record<string, Record<string, { orders: number; orderSum: number }>> = {};
    const priceBy: Record<string, number> = {};
    const way = { to: bag(), from: bag() };
    const stockCoverage = { stock: false, available: false, to: ordersComplete, from: false };
    const addTo = (w: Bag, name: string, offer: unknown, q: number, sum: number) => {
      w.n += q; w.sum += sum;
      const it = w.items[name] || (w.items[name] = { n: 0, sum: 0 }); it.n += q; it.sum += sum;
      const c = codeOf(offer); if (c) w.codes[c] = (w.codes[c] || 0) + q;
    };
    const spanFrom = dayMsk(sinceOf(span));
    const stCount: Record<string, number> = {};
    const seen = new Set<string>();
    for (const po of [...fbo, ...fbs]) {
      const pn = String(po.posting_number || po.order_id || "");
      if (pn && seen.has(pn)) continue; seen.add(pn);
      const st = String(po.status || "?"); stCount[st] = (stCount[st] || 0) + 1;
      const processed = po.in_process_at || po.created_at || po.order_date;
      for (const p of (po.products || [])) {
        const q = num(p.quantity) || 1, price = pr(p.price);
        if (p.offer_id) priceBy[String(p.offer_id)] = price || priceBy[String(p.offer_id)] || 0;
        if (p.sku) priceBy[String(p.sku)] = price || priceBy[String(p.sku)] || 0;
        if (st === "cancelled") continue;
        const nm = String(p.name || p.offer_id || p.sku || "Товар").slice(0, 80);
        if (st === "delivering") {
          if (!codeOf(p.offer_id) || num(p.quantity) <= 0) stockCoverage.to = false;
          addTo(way.to, nm, p.offer_id, q, price * q);
        }
        if (!processed) continue;
        const d = dayMsk(processed);
        if (d < spanFrom) continue;
        const o = orders[d] || (orders[d] = { n: 0, sum: 0, p: {} });
        o.n += q; o.sum += price * q;
        const code = codeOf(p.offer_id);
        if (code) { const day = dailyProducts[d] || (dailyProducts[d] = {}); const item = day[code] || (day[code] = { orders: 0, orderSum: 0 }); item.orders += q; item.orderSum += price * q; }
        o.p[nm] = (o.p[nm] || 0) + q;
      }
    }
    dbg.statuses = stCount;

    // ---- в пути от покупателя (возвраты) ----
    const retStatuses: Record<string, number> = {};
    try {
      let last = 0;
      for (let i = 0; i < 10; i++) {
        const j = await post("/v1/returns/list", { filter: {}, limit: 500, last_id: last });
        const arr: Any[] = j?.returns;
        if (!Array.isArray(arr)) throw new Error("Возвраты: неполный ответ");
        const previousLast = last;
        for (const r of arr) {
          const st = String(r?.visual?.status?.display_name || r?.visual?.status?.sys_name || "?");
          retStatuses[st] = (retStatuses[st] || 0) + 1;
          if (/в пути|едет|везут|возвращается|перемещ|доставляется на склад/i.test(st) && !/получен|выдан|утилиз|принят|на складе/i.test(st)) {
            const rp = r.product || {}; const q = num(rp.quantity) || 1;
            if (!codeOf(rp.offer_id) || num(rp.quantity) <= 0) throw new Error("Возвраты: нет кода товара или количества");
            addTo(way.from, String(rp.name || rp.offer_id || "Товар").slice(0, 80), rp.offer_id, q, pr(rp.price) * q);
          }
          last = Math.max(last, num(r.id));
        }
        if (!j?.has_next) { stockCoverage.from = true; break; }
        if (last <= previousLast || i === 9) throw new Error("Возвраты: неполная выгрузка");
      }
    } catch (e) { errors.push((e as Error).message); }

    // цены из каталога (для суммы остатков)
    try {
      let last = "";
      for (let i = 0; i < 20; i++) {
        const j = await post("/v5/product/info/prices", { filter: { visibility: "ALL" }, limit: 1000, cursor: last });
        const items: Any[] = j?.items || [];
        for (const it of items) { const p0 = pr(it?.price); if (p0 && it.offer_id && !priceBy[String(it.offer_id)]) priceBy[String(it.offer_id)] = p0; if (p0 && it.product_id) priceBy[String(it.product_id)] = priceBy[String(it.product_id)] || p0; }
        last = j?.cursor || "";
        if (!last || items.length < 1000) break;
      }
    } catch (e) { notes.push((e as Error).message); }

    // ---- остатки на складах Озон ----
    let stock: (Bag & { byWh: Record<string, number> }) | null = null;
    const stockOnHand: Record<string, number> = Object.create(null);
    try {
      const report = await collectStocks("ozon", { clientId: H["Client-Id"], apiKey: H["Api-Key"] }, { signal: req.signal, allowPartialAnalytics: true });
      const available = { ...bag(), byWh: {} as Record<string, number> };
      for (const row of report.rows) {
        const quantity = row.available_stock_count;
        if (!Number.isInteger(quantity) || quantity < 0 || !codeOf(row.offer_id)) {
          throw new Error("неполный ответ склада");
        }
        if (!quantity) continue;
        const price = priceBy[String(row.offer_id)] || priceBy[String(row.sku)] || 0;
        const warehouse = String(row.warehouse_name || "Склад");
        available.byWh[warehouse] = (available.byWh[warehouse] || 0) + quantity;
        addTo(available, String(row.name || row.offer_id).slice(0, 80), row.offer_id, quantity, price * quantity);
      }
      if (report.analyticsComplete !== false) {
        stock = available;
        stockCoverage.available = true;
      } else {
        errors.push("Аналитика остатков Ozon недоступна: " + report.analyticsError);
      }

      // present в каталоге включает резерв. Берём только FBO, без остатков продавца FBS.
      for (const item of report.products) {
        const code = codeOf(item.offer_id);
        const quantities = item.stocks?.stocks;
        if (!code || !Array.isArray(quantities)) throw new Error("нет данных FBO из каталога");
        for (const row of quantities) {
          if (row.source !== "fbo") continue;
          if (!Number.isInteger(row.present) || !Number.isInteger(row.reserved) ||
              row.present < 0 || row.reserved < 0 || row.reserved > row.present) {
            throw new Error("нет подтверждённого остатка FBO с резервом");
          }
          stockOnHand[code] = (stockOnHand[code] || 0) + row.present;
        }
      }
      stockCoverage.stock = true;
    } catch (e) { errors.push("Остатки Озон: " + (e as Error).message.replace(/^HTTP_(\d{3})$/, "HTTP $1")); }

    const nothing = !Object.keys(orders).length && !way.to.n && !stock?.n;
    if (nothing && errors.length && errors.every((e) => /\b(401|403)\b/.test(e))) return json({ error: "Озон отклонил ключ: " + errors[0] }, 502);
    let buyouts: Record<string, Record<string, number>> | null = null;
    try {
      if (!includeBuyouts) throw new Error("Обновление отчёта отложено");
      const combined: Record<string, Record<string, number>> = {};
      for (const schema of ["fbo", "fbs"]) {
      let schemaData: Record<string, Record<string, number>> | null = null;
      const report = await post("/v1/report/postings/create", { filter: { processed_at_from: sinceOf(90), processed_at_to: nowIso, delivery_schema: [schema] }, language: "DEFAULT" });
      if (!report?.result?.code) throw new Error("Нет кода отчёта выкупов");
      for (let attempt = 0; attempt < 60; attempt++) {
        const info = await post("/v1/report/info", { code: report.result.code });
        if (info.result?.status === "failed") throw new Error("Не удалось сформировать отчёт выкупов");
        if (info.result?.file) {
          const file = await fetch(info.result.file); if (!file.ok) throw new Error("Не удалось скачать отчёт выкупов");
          schemaData = aggregateBuyouts(await file.text(), spanFrom, dayMsk(nowIso)); break;
        }
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      if (!schemaData) throw new Error("Отчёт выкупов ещё формируется. Повторите обновление позже");
      for (const [day, items] of Object.entries(schemaData)) for (const [code, n] of Object.entries(items)) { const target = combined[day] || (combined[day] = {}); target[code] = (target[code] || 0) + n; }
      }
      buyouts = combined;
    } catch (e) { errors.push("Выкупы: " + (e as Error).message); }
    for(let d=spanFrom;d<=dayMsk(nowIso);d=new Date(Date.parse(d+'T12:00:00Z')+864e5).toISOString().slice(0,10)){
      if(ordersComplete){orders[d]??={n:0,sum:0,p:{}};dailyProducts[d]??={};}
      if(buyouts)buyouts[d]??={};
    }
    return json({ v: 2, updatedAt: new Date().toISOString(), stockSnapshotAt: nowIso, stockCoverage, stockOnHand, span, ordersComplete, orders, dailyProducts, buyouts, way, stock, errors, notes, dbg, retStatuses });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
