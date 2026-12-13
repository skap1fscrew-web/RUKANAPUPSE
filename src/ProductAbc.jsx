import {useEffect, useMemo, useState} from "react";
import {CalendarDays, ChevronRight, Columns3, Package, RefreshCw} from "lucide-react";
import {rnpAbcKey} from "./lib/rnpGroups";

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
        if (!controller.signal.aborted) setState({project, value, error: false});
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
  return [state?.project === project ? state : null, () => retry(value => value + 1)];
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
  return "Категория ABC: " + row.category + " · " + periodLabel(report.from, report.to);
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
          {visible.map(({id, product}) => {
            const manualCategory = manual[rnpAbcKey(market, product.id)];
            return <div key={id} className="product-abc-item">
              <Identity product={product} onOpen={onOpen} />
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

export default function ProductAbc({state, retry, products, manualCategories, onOpen}) {
  const [market, setMarket] = useState("ozon");
  const data = state?.value;
  const report = data?.markets[market];
  const compare = market === "compare";
  const range = hasAbcReport(report) ? periodLabel(report.from, report.to) : data ? periodLabel(data.expectedFrom, data.expectedTo) : "";

  return <section className="product-abc" aria-label="ABC-анализ товаров">
    <div className="product-abc-toolbar">
      <div className="products-segment" role="group" aria-label="Площадка для ABC">
        {Object.entries(markets).map(([value, name]) =>
          <button key={value} type="button" aria-pressed={market === value} onClick={() => setMarket(value)}>{name}</button>)}
        <button type="button" aria-pressed={compare} onClick={() => setMarket("compare")}><Columns3 size={15} aria-hidden="true" />Сравнение</button>
      </div>
      <div className="product-abc-options">
        <span className="product-abc-chip">Заказы, шт.</span>
        <span className="product-abc-chip"><CalendarDays size={15} aria-hidden="true" />28 дней</span>
      </div>
    </div>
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
  </section>;
}
