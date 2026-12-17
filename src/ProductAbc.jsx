import {useEffect, useMemo, useRef, useState} from "react";
import {ArrowRight, ChevronDown, ChevronRight, Columns3, GripVertical, Package, Pause, Pin, RefreshCw, X} from "lucide-react";
import {timewebClient} from "./lib/timewebClient";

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
    const channel = timewebClient.channel("product-abc:" + project)
      .on("postgres_changes", {event: "UPDATE", schema: "app_private", table: "product_abc_review", filter: "project=eq." + project}, () => {
        if (controller.signal.aborted) return;
        if (loading) reloadPending = true;
        else void load();
      }).subscribe();
    return () => {
      controller.abort();
      clearInterval(timer);
      void timewebClient.removeChannel(channel);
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
    (id, action) => save(timewebClient.decideProductAbc(project, id, action)),
    (id, market, category) => save(timewebClient.saveManualProductAbc(project, id, market, category)),
  ];
}

function Identity({product, onOpen}) {
  return <button type="button" className="product-abc-identity" title={product.name || undefined} onClick={() => onOpen(product.id)}>
    <span className="product-abc-photo">
      {product.image ? <img src={product.image} alt="" loading="lazy" draggable={false} /> : <Package size={15} aria-hidden="true" />}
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

function CategorySelect({market, product, row, report, readOnly, saving, onSave, compact = false}) {
  const category = row?.category ?? "";
  const title = abcRowTitle(report, row);
  if (readOnly) return compact || row?.manual ? <ProductAbcBadge value={category} title={title} manual={row?.manual} /> : null;
  return <span className={compact
    ? "product-abc-category product-abc-select product-abc-select-comparison"
    : "product-abc-select product-abc-card-handle"} data-category={category} data-manual={Boolean(row?.manual)}>
    {compact && <span aria-hidden="true">{category || "—"}</span>}
    {row?.manual ? <Pin size={compact ? 11 : 13} aria-hidden="true" />
      : compact ? <ChevronDown size={11} aria-hidden="true" /> : <GripVertical size={14} aria-hidden="true" />}
    <select value={category} disabled={Boolean(saving)} title={title}
      aria-label={["Категория ABC", product.code || product.name, markets[market], row?.manual && "Назначена вручную"].filter(Boolean).join(" · ")}
      onChange={event => {
        const value = event.target.value;
        if (value) void onSave(product, market, value === "reset" ? null : value === "pin" ? category : value);
      }}>
      {!category && <option value="" disabled>Вне ABC</option>}
      {ABC_CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
      {row?.manual ? <option value="reset">Вернуть расчётную{row.automaticCategory ? " · " + row.automaticCategory : ""}</option>
        : category && <option value="pin">Закрепить {category}</option>}
    </select>
  </span>;
}

function Comparison({data, products, onOpen, readOnly, saving, onSave}) {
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
        {Object.keys(markets).map(market => <td key={market}>
          <CategorySelect compact market={market} product={product} row={indexes[market].get(String(product.id))}
            report={data.markets[market]} readOnly={readOnly} saving={saving} onSave={onSave} />
        </td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Buckets({report, market, products, onOpen, readOnly, saving, onSave, feedback}) {
  const drag = useRef(null);
  const [dragged, setDragged] = useState(null);
  const [destination, setDestination] = useState(null);
  function endDrag() {
    drag.current = null;
    setDragged(null);
    setDestination(null);
  }
  const dragProps = row => ({
    draggable: !readOnly && !saving,
    "data-dragged": dragged === row.id,
    "aria-busy": saving?.id === row.product.id && saving.market === market ? true : undefined,
    onDragStart(event) {
      if (readOnly || saving) { event.preventDefault(); return; }
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-allplugs-abc-product", String(row.id));
      drag.current = row;
      setDragged(row.id);
    },
    onDragEnd: endDrag,
  });
  const canDrop = category => drag.current && drag.current.category !== category && !saving && !readOnly;
  const cardError = product => feedback?.error && feedback.id === product.id
    ? <span className="product-abc-warning" role="alert">{feedback.error}</span> : null;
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
        return <div key={category} className="product-abc-dropzone" data-abc-bucket={category} data-drop-target={destination === category}
          onDragOver={event => {
            if (!canDrop(category)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDestination(category);
          }}
          onDragLeave={event => {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
            setDestination(current => current === category ? null : current);
          }}
          onDrop={event => {
            if (!canDrop(category) || event.dataTransfer.getData("application/x-allplugs-abc-product") !== String(drag.current.id)) return;
            event.preventDefault();
            const {product} = drag.current;
            event.currentTarget.querySelector("details").open = true;
            endDrag();
            void onSave(product, market, category);
          }}>
          <details className="product-abc-bucket" open>
            <summary><ChevronRight size={14} aria-hidden="true" /><ProductAbcBadge value={category} />
              <span>Корзина {category}</span>
              <span className="product-abc-count" title="Количество товаров в категории">{countLabel} тов.</span>
            </summary>
            {visible.map(row => {
              const note = categoryNote(row);
              return <div key={row.id} className="product-abc-item" {...dragProps(row)}>
                <div className="product-abc-item-head">
                  <Identity product={row.product} onOpen={onOpen} />
                  <CategorySelect market={market} product={row.product} row={row} report={report} readOnly={readOnly} saving={saving} onSave={onSave} />
                </div>
                {note && <div className="product-abc-stock-note">{note}</div>}
                {cardError(row.product)}
              </div>;
            })}
            {!visible.length && <div className="product-abc-detail">Нет товаров</div>}
          </details>
        </div>;
      })}
    </div>
    {!!extra.length && <details className="product-abc-extra">
      <summary><ChevronRight size={14} aria-hidden="true" />Вне ABC</summary>
      {extra.map(row => <div key={row.id}>
        <div className="product-abc-extra-row" {...dragProps(row)}>
          <Identity product={row.product} onOpen={onOpen} />
          <span className="product-abc-detail">{reasons[row.reason]}</span>
          <CategorySelect market={market} product={row.product} row={row} report={report} readOnly={readOnly} saving={saving} onSave={onSave} />
        </div>
        {cardError(row.product)}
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

export default function ProductAbc({state, retry, market, onMarket, queueOpen, onCloseQueue, onDecide, onSaveManual, readOnly, products, allProducts, onOpen}) {
  const data = state?.value;
  const report = data?.markets[market];
  const compare = market === "compare";
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(null);
  const [feedback, setFeedback] = useState(null);
  async function saveCategory(product, scope, category) {
    if (readOnly || savingRef.current) return;
    savingRef.current = true;
    setSaving({id: product.id, market: scope});
    setFeedback(null);
    try {
      await onSaveManual(product.id, scope, category);
      setFeedback({market: scope, message: [product.code || product.name, markets[scope],
        category ? "Категория " + category : "Расчётная категория восстановлена"].filter(Boolean).join(" · ")});
    } catch (error) {
      setFeedback({market: scope, id: product.id, error: error.message || "Не удалось сохранить категорию"});
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  }
  const currentFeedback = feedback && (compare || feedback.market === market) ? feedback : null;

  return <div className="product-abc-layout" data-review-open={queueOpen}>
    <section className="product-abc" aria-label="ABC-анализ товаров">
    <span className="sr-only" role="status">{currentFeedback?.message}</span>
    <div className="product-abc-meta" aria-live="polite">
      {compare && currentFeedback?.error && <span className="product-abc-warning" role="alert">{currentFeedback.error}</span>}
      {report?.status === "stale" && <span className="product-abc-warning">Показан последний полный период</span>}
      {report?.status === "unavailable" && <span className="product-abc-warning">Данные площадки для расчёта ABC недоступны</span>}
      {report?.status === "incomplete" && <span className="product-abc-warning">Для расчёта ABC загружено дней {report.covered} из {data.period}</span>}
      {state?.error && <span className="product-abc-warning">
        Не удалось загрузить данные <button type="button" onClick={retry}><RefreshCw size={13} aria-hidden="true" />Повторить</button>
      </span>}
    </div>
    {!state && <p className="product-abc-message" role="status">Загружаем заказы…</p>}
    {data && (compare ? <Comparison data={data} products={products} onOpen={onOpen} readOnly={readOnly} saving={saving} onSave={saveCategory} />
      : <Buckets key={market} report={report} market={market} products={products} onOpen={onOpen} readOnly={readOnly}
        saving={saving} onSave={saveCategory} feedback={currentFeedback} />)}
    </section>
    {queueOpen && <ProductAbcReview review={data?.review} products={allProducts} onOpen={onOpen} onClose={onCloseQueue}
      readOnly={readOnly} onDecide={async (offer, action) => {
        await onDecide(offer.id, action);
        if (action === "accept") onMarket(offer.market);
      }} />}
  </div>;
}
