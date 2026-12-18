import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import "./OzonMiniCalculator.css";

export const CalculatorHeaderSlot = createContext(null);

export default function CalculatorFrame({ embedded, title, label = title, product, anchor, onClose, expanded, parameters, refreshState, children }) {
  const headerSlot = useContext(CalculatorHeaderSlot);
  const panel = useRef(null);
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 600, width: 318, stacked: false });
  const close = () => {
    onClose();
    anchor?.focus();
  };

  useLayoutEffect(() => {
    if (embedded || !anchor) return;
    const node = panel.current;
    const place = () => {
      const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const rect = anchor.getBoundingClientRect();
      const height = node.getBoundingClientRect().height / zoom;
      const viewportWidth = window.innerWidth / zoom;
      const viewportHeight = window.innerHeight / zoom;
      const stacked = expanded && viewportWidth < 506;
      const preferredWidth = expanded ? (stacked ? 348 : 566) : 318;
      const width = Math.min(preferredWidth, viewportWidth - 16);
      let left = rect.right / zoom + 10;
      if (left + width > viewportWidth - 8) left = rect.left / zoom - width - 10;
      const next = {
        left: Math.max(8, Math.min(left, viewportWidth - width - 8)),
        top: Math.max(8, Math.min(rect.top / zoom - 100, viewportHeight - height - 8)),
        maxHeight: viewportHeight - 16,
        width,
        stacked,
      };
      setPosition(previous => Object.keys(next).every(key => previous[key] === next[key]) ? previous : next);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, embedded, expanded]);

  useEffect(() => {
    if (!embedded) panel.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [embedded]);

  useEffect(() => {
    if (embedded) return;
    const outside = event => {
      if (!panel.current?.contains(event.target) && !anchor?.contains(event.target)) onClose();
    };
    const escape = event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      anchor?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, embedded, onClose]);

  const content = <>
    <div className="oz-mini-primary">
      {!embedded && <>
        <header className="oz-mini-head">
          <h3>{title}</h3>
          <div className="oz-mini-head-actions">
            {refreshState && <button type="button" className="oz-mini-icon" aria-label="Обновить из РНП"
              title={refreshState.disabled ? "У товара нет артикула" : "Обновить из РНП"}
              onClick={refreshState.refresh} disabled={refreshState.loading || refreshState.disabled}>
              <RefreshCw size={14} className={refreshState.loading ? "motion-safe:animate-spin" : undefined} />
            </button>}
            <button type="button" className="oz-mini-icon" aria-label="Закрыть калькулятор" onClick={close}><X size={14} /></button>
          </div>
        </header>
        {product.code && <div className="oz-mini-sub">{product.code}</div>}
        {refreshState && <div className="oz-mini-refresh-status" role="status" title={refreshState.hint}>
          {refreshState.loadingMessage || refreshState.message}
        </div>}
      </>}
      {embedded && refreshState && headerSlot && createPortal(<div className="flex items-center justify-end gap-2">
        <span role="status" className="text-xs text-[#636877]" title={refreshState.hint}>{refreshState.loadingMessage || refreshState.message}</span>
        <button type="button" className="oz-mini-icon" aria-label="Обновить из РНП"
          title={refreshState.disabled ? "У товара нет артикула" : "Обновить из РНП с заменой ручных значений"}
          onClick={refreshState.refresh} disabled={refreshState.loading || refreshState.disabled}>
          <RefreshCw size={14} className={refreshState.loading ? "motion-safe:animate-spin" : undefined} />
        </button>
      </div>, headerSlot)}
      {children}
    </div>
    {parameters}
  </>;

  if (embedded) return <div className="oz-mini oz-mini-inline">{content}</div>;
  const { stacked, ...panelStyle } = position;
  return createPortal(
    <section ref={panel} className={"oz-mini oz-mini-compact" + (stacked ? " oz-mini-stacked" : "")}
      role="dialog" aria-label={product.code ? label + " · " + product.code : label}
      style={{ ...panelStyle, "--oz-mini-max-height": position.maxHeight + "px" }}>
      {content}
    </section>,
    document.body,
  );
}

export function CalculatorParameters({ id, embedded, onClose, commission, logistics, fees }) {
  if (embedded) return <aside id={id} className="oz-mini-detail-body" aria-label="Параметры расчёта">
    <div className="oz-mini-detail-layout">
      <div className="oz-mini-logistics">{logistics}</div>
      <div className="oz-mini-charges">{commission}{fees}</div>
    </div>
  </aside>;

  return <aside id={id} className="oz-mini-detail-body"
    aria-label="Параметры расчёта справа">
    <div className="oz-mini-head">
      <h4>ПАРАМЕТРЫ РАСЧЁТА</h4>
      <button type="button" className="oz-mini-icon" aria-label="Скрыть параметры" onClick={onClose}><X size={14} /></button>
    </div>
    <div className="oz-mini-detail-layout">
      <div className="oz-mini-commission">{commission}</div>
      <div className="oz-mini-rule" />
      <div className="oz-mini-logistics">{logistics}</div>
      <div className="oz-mini-rule" />
      <div className="oz-mini-fees">{fees}</div>
    </div>
  </aside>;
}

export function CalculatorField({ label, unit, value, onChange, hint, source, estimated, embedded }) {
  return <label className="oz-mini-label" title={hint}>
    <span className="oz-mini-label-row">
      <span>{label}</span>
      {!embedded && source && <span className={"oz-mini-source" + (estimated ? " oz-mini-uncertain" : "")}>{source}</span>}
    </span>
    <span className="oz-mini-input-wrap">
      <input aria-label={label} aria-description={embedded ? hint : undefined} inputMode="decimal" value={value ?? ""}
        onChange={event => onChange(event.target.value)} placeholder="—" className={estimated ? "oz-mini-uncertain" : undefined} />
      <span>{unit}</span>
    </span>
  </label>;
}

export function calculatorFieldSource(entry) {
  if (!entry) return {};
  const date = entry.day && entry.day.slice(8, 10) + "." + entry.day.slice(5, 7);
  const days = Number.isFinite(entry.days) ? entry.days + " из 14 дней" : "";
  const period = entry.from && entry.to ? entry.from + " — " + entry.to : "";
  return {
    source: date || (days ? entry.days + "/14" : "Из РНП"),
    hint: [entry.label || "РНП", entry.day || period, days, entry.uncertain && "Предварительное значение"].filter(Boolean).join(" · "),
    estimated: entry.uncertain === true,
  };
}

function formatCompactResult(key, value) {
  if (key !== "profit") return value.toLocaleString("ru-RU", {minimumFractionDigits: 1, maximumFractionDigits: 1}) + " %";
  const [whole, fraction] = value.toLocaleString("ru-RU", {minimumFractionDigits: 2, maximumFractionDigits: 2}).split(",");
  return <>{whole}<small>,{fraction} ₽</small></>;
}

export function CalculatorResults({ calc, valid = calc.valid, embedded }) {
  const metrics = [
    { key: "profit", label: "Чистая прибыль" },
    { key: "roi", label: embedded ? "Рентабельность" : "ROI" },
    { key: "margin", label: "Маржа" },
  ];
  return <div className="oz-mini-results" aria-live="polite">
    {metrics.map(({ key, label }) => {
      const available = valid && Number.isFinite(calc[key]);
      return <div key={key} data-metric={key}>
        <span>{label}</span>
        <strong className={!available ? "oz-mini-no-result" : calc.profit < 0 ? "oz-mini-loss" : undefined}>
          {available ? <>{embedded && key === "profit" && calc[key] > 0 && "+"}{formatCompactResult(key, calc[key])}</> : "—"}
        </strong>
      </div>;
    })}
  </div>;
}

export function CalculatorTargets({ project, calc, valid = calc.valid, embedded, onChoose }) {
  const goals = project === "droprise" ? [20, 35, 50] : [35, 50, 75, 100, 125];
  return <div className="oz-mini-target-section">
    <div className="oz-mini-target-label">{embedded ? "Цена для рентабельности" : "Цена для целевого ROI"}</div>
    <div className="oz-mini-targets">
      {goals.map(roi => {
        const price = calc.targetPrice(roi / 100);
        const target = Math.ceil(price);
        const available = valid && Number.isFinite(target);
        const displayed = target;
        return <button key={roi} type="button" disabled={!available} onClick={() => onChoose(String(target))}
          title="Подставить цену в калькулятор"><span>{roi}%</span><b>{available ? displayed.toLocaleString("ru-RU") + " ₽" : "—"}</b></button>;
      })}
    </div>
  </div>;
}

export function CalculatorDetailsToggle({ toggleRef, details, detailsId, embedded, onToggle }) {
  const rotation = embedded ? (details ? -90 : 90) : (details ? 180 : 0);
  return <button ref={toggleRef} type="button" className="oz-mini-details-toggle" aria-expanded={details}
    aria-controls={detailsId} onClick={onToggle}>
    {!embedded && <SlidersHorizontal size={16} aria-hidden="true" />}<span>Параметры расчёта</span>
    <ChevronRight size={14} aria-hidden="true" style={{ transform: `rotate(${rotation}deg)` }} />
  </button>;
}
