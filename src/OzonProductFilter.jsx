import React,{useEffect,useId,useLayoutEffect,useRef,useState} from "react";
import {ChevronDown,Image as ImageIcon,Package,Search,X} from "lucide-react";

export default function OzonProductFilter({products,selected,onApply,loading}) {
  const root=useRef(null),trigger=useRef(null),panel=useRef(null),search=useRef(null);
  const id=useId();
  const [draft,setDraft]=useState(null);
  const [query,setQuery]=useState("");
  const open=draft!==null;
  const label=selected.length===1?selected[0]:selected.length?"Товары · "+selected.length:"Все товары";
  const term=query.trim().toLocaleLowerCase("ru");
  const matches=open?products.filter(row=>(row.code+" "+row.name).toLocaleLowerCase("ru").includes(term)):[];
  useEffect(()=>{
    if(!open)return;
    const dismiss=event=>{if(!root.current?.contains(event.target))setDraft(null);};
    document.addEventListener("pointerdown",dismiss);
    document.addEventListener("focusin",dismiss);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss);
      document.removeEventListener("focusin",dismiss);
    };
  },[open]);
  useLayoutEffect(()=>{
    if(!open)return;
    const align=()=>{
      const el=panel.current;
      const anchor=root.current.getBoundingClientRect();
      const scale=anchor.width/root.current.offsetWidth||1;
      const left=Math.max(8,Math.min(anchor.left,document.documentElement.clientWidth-8-el.getBoundingClientRect().width));
      el.style.left=(left-anchor.left)/scale+"px";
      el.style.maxHeight=Math.max(200,(window.innerHeight-anchor.bottom-16)/scale)+"px";
    };
    align();
    window.addEventListener("resize",align);
    return ()=>window.removeEventListener("resize",align);
  },[open]);
  function close() {
    setDraft(null);
    trigger.current.focus({preventScroll:true});
  }
  function apply(next) {
    onApply([...next]);
    close();
  }
  function toggle(code) {
    const next=new Set(draft);
    if(!next.delete(code))next.add(code);
    setDraft(next);
  }
  return <div ref={root} className="relative min-w-0 max-w-full" onKeyDown={event=>{
    if(open&&event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}
  }}>
    <div className={"flex h-8 items-center rounded-[10px] "+(selected.length?"bg-[#EAF2FE] text-[#275D9C]":"bg-[#F5F6F8]")}>
      <button ref={trigger} type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls={open?id:undefined}
        title={label} className="flex h-full min-w-0 items-center gap-2 rounded-[10px] px-3 hover:text-[#1E2023]"
        onClick={()=>{setQuery("");setDraft(open?null:new Set(selected));}}>
        <Package size={15} className="shrink-0" aria-hidden="true"/>
        <span className="max-w-[13ch] truncate">{label}</span>
        <ChevronDown size={14} className={open?"shrink-0 rotate-180":"shrink-0"} aria-hidden="true"/>
      </button>
      {selected.length>0&&<button type="button" aria-label="Сбросить фильтр товаров" title="Сбросить фильтр товаров"
        onClick={()=>apply([])} className="flex h-full items-center rounded-r-[10px] pr-2 hover:text-[#1E2023]">
        <span className="border-l border-[#BDD0EC] pl-2"><X size={14}/></span>
      </button>}
    </div>
    {open&&<div ref={panel} id={id} role="dialog" aria-label="Выбор товаров"
      className="absolute left-0 top-full z-50 mt-1.5 flex w-[345px] max-w-[calc(100vw-16px)] flex-col rounded-[14px] border border-[#E1E5ED] bg-white p-[11px] text-xs text-[#1E2023] shadow-[0_8px_32px_rgba(29,38,57,0.14)]">
      <label className="flex h-9 shrink-0 items-center gap-2 rounded-[9px] bg-[#F5F6F8] px-2.5 text-[#626879] focus-within:ring-1 focus-within:ring-[#B8C6DA]">
        <Search size={15} aria-hidden="true"/>
        <input ref={search} autoFocus type="search" aria-label="Поиск товара" placeholder="Название или артикул"
          className="min-w-0 flex-1 bg-transparent font-medium text-[#1E2023] outline-none" value={query}
          onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
            if(event.key==="Enter"&&!event.nativeEvent.isComposing&&matches.length===1&&!loading){
              event.preventDefault();apply(new Set([...draft,matches[0].code]));
            }
          }}/>
      </label>
      <div className="my-1.5 min-h-0 max-h-[329px] overflow-y-auto overscroll-contain [--ap-check-size:16px]">
        {matches.map(({code,name,image})=><label key={code}
          className="flex h-[47px] cursor-pointer items-center gap-2.5 rounded-lg px-2 hover:bg-[#F5F6F8]">
          <input type="checkbox" checked={draft.has(code)} onChange={()=>toggle(code)}/>
          {image?<img alt="" src={image} loading="lazy" decoding="async" className="h-9 w-7 shrink-0 rounded-md bg-[#F4F5F7] object-contain"/>
            :<span className="grid h-9 w-7 shrink-0 place-items-center rounded-md bg-[#F4F5F7] text-[#626879]"><ImageIcon size={15}/></span>}
          <span className="min-w-0">
            <span className="block truncate text-[11px] font-medium text-[#626879]">{code}</span>
            {name&&<span className="block truncate" title={name}>{name}</span>}
          </span>
        </label>)}
        {!matches.length&&<p role="status" className="p-3 text-[#626879]">{loading?"Загружаем товары…":"Товары не найдены"}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-[#E1E5ED] pt-2">
        <span className="text-[#626879]" aria-live="polite">{draft.size?"Выбрано "+draft.size:"Все товары"}</span>
        <button type="button" className="ml-auto px-1.5 py-2 text-[#626879] hover:text-black disabled:opacity-50" disabled={!draft.size} onClick={()=>{setDraft(new Set());search.current?.focus({preventScroll:true});}}>Сбросить</button>
        <button type="button" className="rounded-[9px] bg-[#1E2023] px-3 py-2 text-white hover:bg-black" onClick={()=>apply(draft)}>Применить</button>
      </div>
    </div>}
  </div>;
}
