import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import "./OzonMiniCalculator.css";

export default function CalculatorFrame({ embedded, title, label = title, product, anchor, onClose, expanded, parameters, children }) {
  const panel = useRef(null);
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 600, width: 360, stacked: false });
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
      const width = Math.min(expanded ? 680 : 360, viewportWidth - 16);
      let left = rect.right / zoom + 10;
      if (left + width > viewportWidth - 8) left = rect.left / zoom - width - 10;
      const next = {
        left: Math.max(8, Math.min(left, viewportWidth - width - 8)),
        top: Math.max(8, Math.min(rect.top / zoom - 100, viewportHeight - height - 8)),
        maxHeight: viewportHeight - 16,
        width,
        stacked: expanded && viewportWidth < 636,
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
          <button type="button" className="oz-mini-icon" aria-label="Закрыть калькулятор" onClick={close}><X size={14} /></button>
        </header>
        <div className="oz-mini-sub" title={product.name}>{product.code} · {product.name}</div>
      </>}
      {children}
    </div>
    {parameters}
  </>;

  if (embedded) return <div className="oz-mini oz-mini-inline">{content}</div>;
  const { stacked, ...panelStyle } = position;
  return createPortal(
    <section ref={panel} className={"oz-mini" + (stacked ? " oz-mini-stacked" : "")}
      role="dialog" aria-label={label + " · " + product.code}
      style={{ ...panelStyle, "--oz-mini-max-height": position.maxHeight + "px" }}>
      {content}
    </section>,
    document.body,
  );
}

export function CalculatorParameters({ id, embedded, onClose, commission, logistics, fees }) {
  return <aside id={id} className="oz-mini-detail-body"
    aria-label={embedded ? "Параметры расчёта" : "Параметры расчёта справа"}>
    {!embedded && <div className="oz-mini-head">
      <h4>ПАРАМЕТРЫ РАСЧЁТА</h4>
      <button type="button" className="oz-mini-icon" aria-label="Скрыть параметры" onClick={onClose}><X size={14} /></button>
    </div>}
    <div className="oz-mini-detail-layout">
      <div className="oz-mini-commission">{commission}</div>
      <div className="oz-mini-rule" />
      <div className="oz-mini-logistics">{logistics}</div>
      <div className="oz-mini-rule" />
      <div className="oz-mini-fees">{fees}</div>
    </div>
  </aside>;
}
