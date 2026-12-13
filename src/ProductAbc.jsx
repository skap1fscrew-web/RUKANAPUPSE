import {Fragment, useEffect, useMemo, useRef, useState} from "react";
import {ArrowRight, ChevronDown, ChevronRight, Columns3, Package, Pause, Pin, RefreshCw, X} from "lucide-react";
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
    let reloadPending = false;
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
        if (reloadPending && !controller.signal.aborted) {
          reloadPending = false;
          void load();
        }
      }
    }
    void load();
    const timer = setInterval(load, 60_000);
    const channel = supabase.channel("product-abc:" + project)
      .on("postgres_changes", {event: "UPDATE", schema: "app_private", table: "product_abc_review", filter: "project=eq." + project}, () => {
        if (controller.signal.aborted) return;
        if (loading) reloadPending = true;
        else void load();
      }).subscribe();
    return () => {
      controller.abort();
      clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [project, enabled, attempt]);
  const reload = () => retry(value => value + 1);
  async function save(request) {
    try {
      const value = await request;
      setState(previous => previous?.project === project && previous.value?.revision > value.revision
        ? previous : {project, value, error: false});
      return value;
    } catch (error) {
      reload();
      throw error;
    }
  }
  return [
    state?.project === project ? state : null,
    reload,
    (id, action) => save(supabase.decideProductAbc(project, id, action)),
    (id, market, category) => save(supabase.saveManualProductAbc(project, id, market, category)),
  ];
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

export function ProductAbcBadge({value, title, manual}) {
  const category = ABC_CATEGORIES.includes(value) ? value : "";
  const label = category ? "Категория ABC: " + category : "Вне ABC";
  return <span className="product-abc-category" data-category={category}
    title={title || label} aria-label={title || label}>{category || "—"}{manual && <Pin size={11} aria-hidden="true" />}</span>;
}

export function abcRowTitle(report, row) {
  if (row?.manual) return ["Категория ABC: " + row.category, "Назначена вручную", categoryNote(row)].filter(Boolean).join(" · ");
  if (!hasAbcReport(report)) return "Категория ABC недоступна";
  if (!row?.category) return reasons[row?.reason] || "Нет данных для ABC";
  return ["Категория ABC: " + row.category, categoryNote(row), periodLabel(report.from, report.to)].filter(Boolean).join(" · ");
}

function categoryNote({hold, reason}) {
  if (hold === "out") return "Нет в наличии";
  if (hold === "restocked") return "Набираются дни в наличии";
  if (reason === "zero" || reason === "unlisted") return reasons[reason];
}

export function ProductAbcMarketSwitch({market, onChange}) {
  return <div className="products-segment" role="group" aria-label="Площадка для ABC">
    {Object.entries(markets).map(([value, name]) =>
      <button key={value} type="button" aria-pressed={market === value} onClick={() => onChange(value)}>{value === "ym" ? "ЯМ" : name}</button>)}
    <button type="button" aria-pressed={market === "compare"} onClick={() => onChange("compare")}><Columns3 size={15} aria-hidden="true" />Сравнение</button>
  </div>;
}

function Comparison({data, products, onOpen, categoryControl, categoryEditor}) {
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
      <tbody>{products.map(product => {
        const editor = Object.keys(markets).map(market => categoryEditor(product, market, indexes[market].get(String(product.id)))).find(Boolean);
        return <Fragment key={product.id}>
          <tr>
            <td><Identity product={product} onOpen={onOpen} /></td>
            {Object.keys(markets).map(market => <td key={market}>{categoryControl(product, market, indexes[market].get(String(product.id)))}</td>)}
          </tr>
          {editor && <tr className="product-abc-edit-row"><td colSpan={4}>{editor}</td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
}

function Buckets({report, market, products, onOpen, categoryControl, categoryEditor}) {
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
        const {count} = report.groups[category];
        const visible = groups[category];
        const countLabel = visible.length === count ? numbers.format(count) : numbers.format(visible.length) + " из " + numbers.format(count);
        return <details key={category} className="product-abc-bucket" open>
          <summary><ChevronRight size={14} aria-hidden="true" /><ProductAbcBadge value={category} />
            <span>Корзина {category}</span>
            <span className="product-abc-count" title="Количество товаров в категории">{countLabel} тов.</span>
          </summary>
          {visible.map(row => {
            const note = categoryNote(row);
            return <div key={row.id} className="product-abc-item">
              <div className="product-abc-item-head">
                <Identity product={row.product} onOpen={onOpen} />
                {categoryControl(row.product, market, row)}
              </div>
              {note && <div className="product-abc-stock-note">{note}</div>}
              {categoryEditor(row.product, market, row)}
            </div>;
          })}
          {!visible.length && <div className="product-abc-detail">Нет товаров</div>}
        </details>;
      })}
    </div>
    {!!extra.length && <details className="product-abc-extra">
      <summary><ChevronRight size={14} aria-hidden="true" />Вне ABC</summary>
      {extra.map(row => <div key={row.id}>
        <div className="product-abc-extra-row">
          <Identity product={row.product} onOpen={onOpen} />
          <span className="product-abc-detail">{reasons[row.reason]}</span>
          {categoryControl(row.product, market, row)}
        </div>
        {categoryEditor(row.product, market, row)}
      </div>)}
    </details>}
  </>;
}

function ManualCategoryEditor({product, market, row, onSave, onClose}) {
  const [draft, setDraft] = useState(row?.category ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const initialOption = useRef(null);
  useEffect(() => { initialOption.current?.focus(); }, []);
  async function save(category) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(product.id, market, category);
      onClose(true);
    } catch (failure) {
      setError(failure.message || "Не удалось сохранить категорию");
      setBusy(false);
    }
  }
  const label = row?.manual ? "Вручную · " + row.category : "По расчёту · " + (row?.category ?? "Вне ABC");
  return <div id="product-abc-manual" className="product-abc-manual" role="group" aria-labelledby="product-abc-manual-heading"
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!busy) onClose();
      }
    }}>
    <header>
      <div>
        <h3 id="product-abc-manual-heading">Категория ABC · {market === "ym" ? "ЯМ" : markets[market]}</h3>
        <span className="product-abc-detail">{[product.code || product.name, label].filter(Boolean).join(" · ")}</span>
      </div>
      <button type="button" className="products-icon" disabled={busy} onClick={() => onClose()} aria-label="Закрыть выбор категории"><X size={15} /></button>
    </header>
    <div className="products-segment product-abc-manual-options" role="group" aria-label="Выбрать категорию">
      {ABC_CATEGORIES.map(value => <button key={value} type="button" disabled={busy}
        ref={value === (row?.category ?? "A") ? initialOption : undefined}
        aria-pressed={draft === value} onClick={() => setDraft(value)}>{value}</button>)}
    </div>
    {error && <p className="product-abc-warning" role="alert">{error}</p>}
    <div className="product-abc-decisions">
      {row?.manual && <button type="button" className="product-abc-leave" disabled={busy}
        title={row.automaticCategory ? "Вернуть категорию " + row.automaticCategory : "Вернуть товар вне ABC"}
        onClick={() => save(null)}>Вернуть расчётную</button>}
      <button type="button" className="products-add" disabled={busy || !draft || (row?.manual && draft === row.category)} onClick={() => save(draft)}>
        {busy ? "Сохраняем…" : "Сохранить"}
      </button>
    </div>
  </div>;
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

export default function ProductAbc({state, retry, market, onMarket, queueOpen, onCloseQueue, onDecide, onSaveManual, readOnly, products, allProducts, onOpen}) {
  const data = state?.value;
  const report = data?.markets[market];
  const compare = market === "compare";
  const section = useRef(null);
  const [selection, setSelection] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => { setSelection(null); }, [market]);
  const isEditing = (product, scope) => selection?.id === product.id && selection.market === scope;
  const categoryControl = (product, scope, row) => {
    const title = abcRowTitle(data.markets[scope], row);
    if (readOnly) return <ProductAbcBadge value={row?.category} title={title} manual={row?.manual} />;
    const open = isEditing(product, scope);
    return <button type="button" className="product-abc-category product-abc-edit-trigger" data-category={row?.category ?? ""}
      data-abc-trigger={scope + ":" + product.id} aria-expanded={open} aria-controls={open ? "product-abc-manual" : undefined}
      title={title} aria-label={["Изменить категорию ABC", product.code || product.name, markets[scope], row?.category || "Вне ABC", row?.manual && "Назначена вручную"].filter(Boolean).join(" · ")}
      onClick={() => setSelection(open ? null : {id: product.id, market: scope})}>
      {row?.category ?? "—"}{row?.manual ? <Pin size={11} aria-hidden="true" /> : <ChevronDown size={11} aria-hidden="true" />}
    </button>;
  };
  const categoryEditor = (product, scope, row) => {
    if (readOnly || !isEditing(product, scope)) return null;
    const choice = selection;
    return <ManualCategoryEditor key={scope + ":" + product.id} product={product} market={scope} row={row}
      onSave={onSaveManual} onClose={saved => {
        setSelection(current => current === choice ? null : current);
        if (saved) setAnnouncement("Категория ABC обновлена · " + [product.code, markets[scope]].filter(Boolean).join(" · "));
        requestAnimationFrame(() => {
          if (!section.current?.querySelector('[aria-expanded="true"][data-abc-trigger]')) {
            const trigger = section.current?.querySelector('[data-abc-trigger="' + scope + ":" + CSS.escape(String(product.id)) + '"]');
            const bucket = trigger?.closest("details");
            if (saved && bucket) bucket.open = true;
            trigger?.focus();
          }
        });
      }} />;
  };

  return <div className="product-abc-layout" data-review-open={queueOpen}>
    <section ref={section} className="product-abc" aria-label="ABC-анализ товаров">
    <span className="sr-only" role="status">{announcement}</span>
    <div className="product-abc-meta" aria-live="polite">
      {report?.status === "stale" && <span className="product-abc-warning">Показан последний полный период</span>}
      {report?.status === "unavailable" && <span className="product-abc-warning">Данные площадки для расчёта ABC недоступны</span>}
      {report?.status === "incomplete" && <span className="product-abc-warning">Для расчёта ABC загружено дней {report.covered} из {data.period}</span>}
      {state?.error && <span className="product-abc-warning">
        Не удалось загрузить данные <button type="button" onClick={retry}><RefreshCw size={13} aria-hidden="true" />Повторить</button>
      </span>}
    </div>
    {!state && <p className="product-abc-message" role="status">Загружаем заказы…</p>}
    {data && (compare ? <Comparison data={data} products={products} onOpen={onOpen} categoryControl={categoryControl} categoryEditor={categoryEditor} />
      : <Buckets key={market} report={report} market={market} products={products} onOpen={onOpen} categoryControl={categoryControl} categoryEditor={categoryEditor} />)}
    </section>
    {queueOpen && <ProductAbcReview review={data?.review} products={allProducts} onOpen={onOpen} onClose={onCloseQueue}
      readOnly={readOnly} onDecide={async (offer, action) => {
        await onDecide(offer.id, action);
        if (action === "accept") onMarket(offer.market);
      }} />}
  </div>;
}
