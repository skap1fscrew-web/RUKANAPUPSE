import {useEffect, useMemo, useState} from "react";
import {ArrowRight, ChevronRight, Columns3, Package, Pause, RefreshCw, X} from "lucide-react";
import {rnpAbcKey} from "./lib/rnpGroups";
import {supabase} from "./lib/supabase";

const markets = {ozon: "Ozon", wb: "WB", ym: "Яндекс Маркет"};
export const ABC_CATEGORIES = ["A", "B", "C"];
const reasons = {
  duplicate: "Несколько товаров связаны с одним артикулом",
  missing: "Неполные данные по товару",
  unlinked: "Товар не сопоставлен",
  unlisted: "Нет на площадке",
  zero: "Нет заказов",
};
const dayFormat = new Intl.DateTimeFormat("ru-RU", {day: "numeric", month: "short", timeZone: "UTC"});
const percent = new Intl.NumberFormat("ru-RU", {style: "percent", maximumFractionDigits: 1});
const numbers = new Intl.NumberFormat("ru-RU");
const dateLabel = day => dayFormat.format(new Date(day + "T12:00:00Z"));
const periodLabel = (from, to) => dateLabel(from) + " – " + dateLabel(to);
export const hasAbcReport = value => value?.status === "ready" || value?.status === "stale";

export function useProductAbc(project, enabled) {
  const [state, setState] = useState(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch("/api/product-abc?" + new URLSearchParams({project}), {
          credentials: "include", signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("ABC недоступен");
        const value = await response.json();
        if (!controller.signal.aborted) setState(previous => previous?.project === project && previous.value?.revision > value.revision
          ? previous : {project, value, error: false});
      } catch {
        if (!controller.signal.aborted) setState(previous => ({
          project, value: previous?.project === project ? previous.value : null, error: true,
        }));
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [project, enabled, attempt]);
  const reload = () => retry(value => value + 1);
  async function decide(id, action) {
    try {
      const value = await supabase.decideProductAbc(project, id, action);
      setState(previous => previous?.project !== project || previous.value?.revision > value.revision
        ? previous : {project, value, error: false});
      return value;
    } catch (error) {
      reload();
      throw error;
    }
  }
  return [state?.project === project ? state : null, reload, decide];
}

function Identity({product, onOpen}) {
  return <button type="button" className="product-abc-identity" title={product.name || undefined} onClick={() => onOpen(product.id)}>
    <span className="product-abc-photo">
      {product.image ? <img src={product.image} alt="" loading="lazy" /> : <Package size={15} aria-hidden="true" />}
    </span>
    <span className="min-w-0">
      <span className="product-abc-detail">{product.code || "—"}</span>
      <span className="product-abc-name">{product.name || "Без названия"}</span>
    </span>
  </button>;
}

export function ProductAbcBadge({value, title}) {
  const category = ABC_CATEGORIES.includes(value) ? value : "";
  const label = category ? "Категория ABC: " + category : "Вне ABC";
  return <span className="product-abc-category" data-category={category}
    title={title || label} aria-label={title || label}>{category || "—"}</span>;
}

export function abcRowTitle(report, row) {
  if (!hasAbcReport(report)) return "Категория ABC недоступна";
  if (!row?.category) return reasons[row?.reason] || "Нет данных для ABC";
  return "Категория ABC: " + row.category + (row.hold === "out" ? " · Нет в наличии"
    : row.hold === "restocked" ? " · Набираются дни в наличии" : "") + " · " + periodLabel(report.from, report.to);
}

export function ProductAbcMarketSwitch({market, onChange}) {
  return <div className="products-segment" role="group" aria-label="Площадка для ABC">
    {Object.entries(markets).map(([value, name]) =>
      <button key={value} type="button" aria-pressed={market === value} onClick={() => onChange(value)}>{name}</button>)}
    <button type="button" aria-pressed={market === "compare"} onClick={() => onChange("compare")}><Columns3 size={15} aria-hidden="true" />Сравнение</button>
  </div>;
}

function Comparison({data, products, manual, onOpen}) {
  const indexes = useMemo(() => Object.fromEntries(Object.entries(data.markets)
    .map(([market, report]) => [market, new Map((report.rows || []).map(row => [row.id, row]))])), [data]);
  return <div className="product-abc-table-wrap">
    <table className="product-abc-table">
      <thead><tr><th scope="col">Товар</th>{Object.entries(markets).map(([market, label]) => {
        const {status, from, to} = data.markets[market];
        return <th key={market} scope="col">{label}
          {status !== "ready" && <span className="product-abc-detail">{status === "stale" ? periodLabel(from, to)
            : status === "unavailable" ? "Не подключён" : "Нет полного периода"}</span>}
        </th>;
      })}</tr></thead>
      <tbody>{products.map(product => <tr key={product.id}>
        <td><Identity product={product} onOpen={onOpen} /></td>
        {Object.keys(markets).map(market => {
          const row = indexes[market].get(String(product.id));
          const report = data.markets[market];
          const manualCategory = manual[rnpAbcKey(market, product.id)];
          return <td key={market}>
            <ProductAbcBadge value={row?.category} title={abcRowTitle(report, row)} />
            {ABC_CATEGORIES.includes(manualCategory) && <span className="product-abc-detail">Раньше вручную {manualCategory}</span>}
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Buckets({market, report, products, manual, onOpen}) {
  const byId = new Map(products.map(product => [String(product.id), product]));
  const groups = Object.fromEntries(ABC_CATEGORIES.map(category => [category, []]));
  const extra = [];
  for (const row of report.rows) {
    if (!byId.has(row.id)) continue;
    const item = {...row, product: byId.get(row.id)};
    if (row.category) groups[row.category].push(item);
    else extra.push(item);
    byId.delete(row.id);
  }
  for (const product of byId.values()) extra.push({id: product.id, product, reason: "missing"});
  return <>
    <div className="product-abc-buckets">
      {ABC_CATEGORIES.map(category => {
        const {units} = report.groups[category];
        const visible = groups[category];
        return <details key={category} className="product-abc-bucket" open>
          <summary><ChevronRight size={14} aria-hidden="true" /><ProductAbcBadge value={category} />
            <span>Корзина {category}</span>
            {report.total > 0 && <span className="product-abc-share" title="Доля заказов">{percent.format(units / report.total)}</span>}
          </summary>
          {visible.map(({id, product, hold}) => {
            const manualCategory = manual[rnpAbcKey(market, product.id)];
            return <div key={id} className="product-abc-item">
              <Identity product={product} onOpen={onOpen} />
              {hold && <div className="product-abc-former">{hold === "out" ? "Нет в наличии" : "Набираются дни в наличии"}</div>}
              {ABC_CATEGORIES.includes(manualCategory) && <div className="product-abc-former">Раньше вручную {manualCategory}</div>}
            </div>;
          })}
          {!visible.length && <div className="product-abc-detail">Нет товаров</div>}
        </details>;
      })}
    </div>
    {!!extra.length && <details className="product-abc-extra">
      <summary><ChevronRight size={14} aria-hidden="true" />Вне ABC</summary>
      {extra.map(({id, product, reason}) => <div key={id} className="product-abc-extra-row">
        <Identity product={product} onOpen={onOpen} />
        <span className="product-abc-detail">{reasons[reason]}</span>
      </div>)}
    </details>}
  </>;
}

function ProductAbcReview({review, products, onOpen, onClose, onDecide, readOnly}) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const offers = review?.offers ?? [];
  const held = review?.held ?? [];
  const pending = offers.filter(offer => offer.status === "pending").length;
  const byId = useMemo(() => new Map(products.map(product => [String(product.id), product])), [products]);
  const first = offers.find(offer => offer.status === "pending") ?? offers[0];
  const category = value => value ?? "Вне ABC";
  async function decide(offer, action) {
    if (busy) return;
    setBusy(offer.id);
    setError("");
    try {
      await onDecide(offer, action);
    } catch (failure) {
      setError(failure.message || "Не удалось сохранить решение");
    } finally {
      setBusy(null);
    }
  }
  return <aside id="products-abc-review" className="product-abc-review" aria-label="Перемещения ABC"
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <header className="product-abc-review-head">
      <div>
        <h3>Перемещения ABC</h3>
        {first && <div className="product-abc-detail">{dateLabel(first.week)} · {periodLabel(first.from, first.to)}</div>}
      </div>
      <button type="button" className="products-icon" onClick={onClose} aria-label="Закрыть перемещения"><X size={15} /></button>
    </header>
    <div className="product-abc-review-summary" aria-live="polite">
      <strong>{pending ? "К согласованию · " + pending : offers.length ? "Все предложения рассмотрены" : "Пока нет предложений"}</strong>
      <span className="product-abc-detail">Изменение держится два среза подряд</span>
    </div>
    {error && <p className="product-abc-warning" role="alert">{error}</p>}
    {offers.map(offer => {
      const product = byId.get(offer.productId);
      return <article key={offer.id} className="product-abc-proposal">
        <div className="product-abc-proposal-head">
          {product ? <Identity product={{...product, code: [product.code, markets[offer.market]].filter(Boolean).join(" · ")}} onOpen={onOpen} />
            : <div><span className="product-abc-detail">{offer.code} · {markets[offer.market]}</span><strong>{offer.name || "Товар"}</strong></div>}
          <div className="product-abc-transition" aria-label={category(offer.before) + " → " + category(offer.after)}>
            <ProductAbcBadge value={offer.before} /><ArrowRight size={14} aria-hidden="true" /><ProductAbcBadge value={offer.after} />
          </div>
        </div>
        <div className="product-abc-evidence"><strong>{numbers.format(offer.previousUnits)} → {numbers.format(offer.units)} шт.</strong>
          <span>Наличие подтверждено {offer.availableDays} из 28 дней</span>
        </div>
        <div className="product-abc-detail">{offer.after ? "По доле заказов товар в корзине " + offer.after : "За период нет заказов при наличии"}</div>
        {offer.status === "pending" ? <div className="product-abc-decisions">
          <button type="button" className="products-add" disabled={readOnly || Boolean(busy)} onClick={() => decide(offer, "accept")}>Подтвердить</button>
          <button type="button" className="product-abc-leave" disabled={readOnly || Boolean(busy)} onClick={() => decide(offer, "keep")}>Оставить {category(offer.before)}</button>
        </div> : <div className={"product-abc-decision-result " + (offer.status === "accept" ? "accepted" : "")}>
          {offer.status === "accept" ? "Перенесён · " + category(offer.after) : "Категория сохранена · " + category(offer.before)}
        </div>}
      </article>;
    })}
    {!!held.length && <details className="product-abc-held">
      <summary><Pause size={13} aria-hidden="true" />Категория сохранена из-за отсутствия товара <ChevronRight size={13} aria-hidden="true" /></summary>
      {held.map(item => <div key={item.market + ":" + item.id} className="product-abc-held-item">
        <ProductAbcBadge value={item.category} />
        <span>{[item.code, item.name, markets[item.market]].filter(Boolean).join(" · ")}</span>
        <span className="product-abc-detail">{item.hold === "out" ? "Нет в наличии" : "Набираются дни в наличии"} с {dateLabel(item.since)}</span>
      </div>)}
    </details>}
  </aside>;
}

export default function ProductAbc({state, retry, market, onMarket, queueOpen, onCloseQueue, onDecide, readOnly, products, allProducts, manualCategories, onOpen}) {
  const data = state?.value;
  const report = data?.markets[market];
  const compare = market === "compare";
  const range = hasAbcReport(report) ? periodLabel(report.from, report.to) : data ? periodLabel(data.expectedFrom, data.expectedTo) : "";

  return <div className="product-abc-layout" data-review-open={queueOpen}>
    <section className="product-abc" aria-label="ABC-анализ товаров">
    <div className="product-abc-meta" aria-live="polite">
      {range && <span>{range}</span>}
      {report?.status === "stale" && <span className="product-abc-warning">Показан последний полный период</span>}
      {state?.error && <span className="product-abc-warning">
        Не удалось загрузить данные <button type="button" onClick={retry}><RefreshCw size={13} aria-hidden="true" />Повторить</button>
      </span>}
    </div>
    {!state && <p className="product-abc-message" role="status">Загружаем заказы…</p>}
    {data && (compare ? <Comparison data={data} products={products} manual={manualCategories} onOpen={onOpen} />
      : hasAbcReport(report) ? <Buckets key={market} market={market} report={report} products={products} manual={manualCategories} onOpen={onOpen} />
      : <p className="product-abc-message">{report.status === "unavailable" ? "Яндекс Маркет для этого проекта пока не подключён к РНП"
        : "Нет полного периода. Загружено дней " + report.covered + " из " + data.period + "."}</p>)}
    </section>
    {queueOpen && <ProductAbcReview review={data?.review} products={allProducts} onOpen={onOpen} onClose={onCloseQueue}
      readOnly={readOnly} onDecide={async (offer, action) => {
        await onDecide(offer.id, action);
        if (action === "accept") onMarket(offer.market);
      }} />}
  </div>;
}
