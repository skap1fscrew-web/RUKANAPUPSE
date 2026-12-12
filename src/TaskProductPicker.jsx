import React, { useId, useMemo, useRef, useState, useLayoutEffect } from "react";
import { Box, Check, ChevronDown, Search, X } from "lucide-react";

const normalize = text => String(text ?? "").trim().toLowerCase().replaceAll("ё", "е");

function ProductRow({ product }) {
  const [failed, setFailed] = useState(false);
  return <>
    <span className="flex h-10 w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#EDF0F4] text-[#636877]">
      {product.image && !failed
        ? <img src={product.image} alt="" className="h-full w-full object-cover" loading="lazy" onError={() => setFailed(true)} />
        : <Box size={16} aria-hidden="true" />}
    </span>
    <span className="min-w-0 text-left text-xs font-semibold leading-tight">
      <span className="block truncate text-[#636877]">{product.code || "—"}</span>
      <span className="mt-0.5 line-clamp-2 break-words">{product.name || "Без названия"}</span>
    </span>
  </>;
}

export default function TaskProductPicker({ products, value, onChange }) {
  const listId = useId();
  const input = useRef(null);
  const list = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const selected = products.find(p => p.id === value);
  const matches = useMemo(() => {
    const text = normalize(query);
    if (!text) return products;
    const words = text.split(/\s+/);
    const exact = [], prefix = [], other = [];
    for (const product of products) {
      const code = normalize(product.code);
      if (code === text) exact.push(product);
      else if (code.startsWith(text)) prefix.push(product);
      else {
        const label = code + " " + normalize(product.name);
        if (words.every(word => label.includes(word))) other.push(product);
      }
    }
    return [...exact, ...prefix, ...other];
  }, [products, query]);
  const active = Math.min(cursor, matches.length - 1);
  useLayoutEffect(() => {
    if (!open) return;
    const box = list.current;
    const option = box.children[active];
    if (!option) return;
    if (option.offsetTop < box.scrollTop) box.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = option.offsetTop + option.offsetHeight - box.clientHeight;
  }, [active, open, query]);

  function close() {
    setOpen(false);
    setQuery("");
    setCursor(0);
  }
  function select(id) {
    onChange(id);
    close();
  }
  function keyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      input.current.blur();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setCursor(Math.max(0, Math.min(matches.length-1, active + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (matches[active]) {
        select(matches[active].id);
        input.current.blur();
      }
    }
  }
  return <div className="min-w-0 rounded-[10px] bg-white" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }}>
    {value && !open ? <div className="flex items-center px-1">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1.5 hover:bg-[#F6F7F9]"
        title="Заменить товар" onClick={() => setOpen(true)}>
        {selected ? <ProductRow key={selected.id} product={selected} /> : <span className="text-xs">Товар недоступен</span>}
        <ChevronDown size={14} className="ml-auto shrink-0 text-[#636877]" />
      </button>
      <button type="button" className="rounded-lg p-1.5 text-[#636877] hover:bg-[#EDF0F4]" aria-label="Убрать товар" onClick={() => select(null)}><X size={15}/></button>
    </div> : <div className="flex h-[34px] items-center gap-2 px-2.5 text-[#636877]">
      <Search size={15} className="shrink-0" aria-hidden="true" />
      <input ref={input} autoFocus={!!value} role="combobox" aria-label="Код или название товара" aria-autocomplete="list"
        aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open && active>=0 ? listId+"-"+active : undefined}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-[#1E2023] placeholder:text-[#858C9B] focus:outline-none"
        value={query} placeholder="Код или название" autoComplete="off"
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={keyDown}
        onChange={event => { setOpen(true); setQuery(event.target.value); setCursor(0); }} />
      {query && <button type="button" aria-label="Очистить поиск товара" onMouseDown={e => e.preventDefault()}
        onClick={() => { setQuery(""); setCursor(0); input.current.focus(); }}><X size={15}/></button>}
    </div>}
    {open && <>
      <div id={listId} ref={list} role="listbox" aria-label="Товары" className="relative max-h-[174px] overflow-y-auto overscroll-contain px-1 pb-1">
        {matches.map((p,i) => <div key={p.id} id={listId+"-"+i} role="option" aria-selected={value===p.id}
          title={[p.code,p.name].filter(Boolean).join(" · ")}
          onMouseDown={event => event.preventDefault()} onClick={() => select(p.id)}
          className={"flex cursor-pointer items-center gap-2 rounded-lg p-1.5 " + (active===i ? "bg-[#E9EDF2]" : "hover:bg-[#F5F6F8]")}>
          <ProductRow product={p}/>
          {value===p.id && <Check size={14} className="ml-auto shrink-0"/>}
        </div>)}
      </div>
      {!matches.length && <div role="status" className="px-3 pb-3 text-xs text-[#636877]">Товары не найдены</div>}
    </>}
  </div>;
}
