import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export default function RnpSettingsPopover({ id, anchor, title, onClose, children }) {
  const panel = useRef(null);
  const closeButton = useRef(null);

  useLayoutEffect(() => {
    const node = panel.current;
    const place = () => {
      const zoom = node.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const rect = anchor.getBoundingClientRect();
      const width = window.innerWidth / zoom;
      const height = window.innerHeight / zoom;
      const below = rect.bottom / zoom + 6;
      const above = rect.top / zoom - 6;
      node.style.width = Math.min(350, width - 16) + "px";
      const spaceBelow = height - below - 8;
      const spaceAbove = above - 8;
      const opensAbove = spaceBelow < node.scrollHeight && spaceAbove > spaceBelow;
      node.style.maxHeight = Math.max(0, opensAbove ? spaceAbove : spaceBelow) + "px";
      node.style.left = Math.max(8, Math.min(rect.right / zoom - node.offsetWidth, width - node.offsetWidth - 8)) + "px";
      node.style.top = (opensAbove ? above - node.offsetHeight : below) + "px";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    closeButton.current.focus({ preventScroll: true });
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  useEffect(() => {
    const outside = event => {
      if (!panel.current?.contains(event.target) && !anchor.contains(event.target)) onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose]);

  function close() {
    onClose();
    anchor.focus({ preventScroll: true });
  }

  return createPortal(
    <section ref={panel} id={id} role="dialog" aria-labelledby={id + "-title"}
      className="fixed z-[115] overflow-y-auto overscroll-contain rounded-xl border border-[#CBCFD8] bg-white p-2 text-[#1E2023] shadow-lg"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}>
      <div className="flex items-center justify-between gap-2 pl-2">
        <h2 id={id + "-title"} className="text-sm font-semibold">{title}</h2>
        <button ref={closeButton} type="button" aria-label="Закрыть окно" onClick={close}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#636877] hover:bg-[#EDF0F4]">
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      {children}
    </section>, document.body,
  );
}
