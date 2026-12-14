import React,{useEffect,useId,useRef,useState} from "react";
import {ChevronRight,Image as ImageIcon,Search,X} from "lucide-react";
import "./OrderedProducts.css";

const share=new Intl.NumberFormat("ru-RU",{style:"percent",minimumFractionDigits:1,maximumFractionDigits:1});
const thousands=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1});

function ShowcasePhoto({image}) {
  const [failed,setFailed]=useState(null);
  return <span className="showcase-photo mb-1 grid aspect-[3/4] w-full place-items-center overflow-hidden rounded-[9px] bg-[#F4F5F7] text-[#626879]">
    {image&&failed!==image?
      <img src={image} alt="" className="h-full w-full object-contain" loading="lazy" decoding="async" onError={()=>setFailed(image)}/>:
      <ImageIcon size={20} aria-hidden="true"/>}
  </span>;
}

function ProductDialog({title,onDismiss,children}) {
  const ref=useRef(null);
  useEffect(()=>{
    const dialog=ref.current;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} aria-label={title} onCancel={onDismiss}
    onClick={event=>{if(event.target===event.currentTarget)onDismiss();}}
    className="m-auto w-[min(540px,94vw)] max-w-[94vw] rounded-2xl bg-white p-0 text-xs text-[#1E2024] shadow-xl backdrop:bg-black/25">
    <div className="flex max-h-[85dvh] flex-col gap-3 p-4">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h3 className="break-all text-sm font-semibold">{title}</h3>
        <button type="button" className="task-action-icon shrink-0 rounded-lg" aria-label="Закрыть" onClick={onDismiss}>
          <X size={17} aria-hidden="true"/>
        </button>
      </div>
      {children}
    </div>
  </dialog>;
}

function ProductPhoto({image,code,name,value,large=false}) {
  const [failed,setFailed]=useState(null);
  const [open,setOpen]=useState(false);
  const size=(large?"h-20 w-[60px]":"h-11 w-[33px]")+" shrink-0 overflow-hidden rounded-md bg-[#F4F5F7]";
  if(!image||failed===image)return <span className={size+" grid place-items-center text-[#626879]"} aria-label="Нет фотографии">
    <ImageIcon size={16} aria-hidden="true"/>
  </span>;
  return <>
    <button type="button" aria-label={"Увеличить фото "+code} aria-haspopup="dialog"
      className={size+" cursor-zoom-in hover:brightness-95"} onClick={()=>setOpen(true)}>
      <img src={image} alt="" className="h-full w-full object-contain" loading="lazy" decoding="async" onError={()=>setFailed(image)}/>
    </button>
    {open&&<ProductDialog title={"Артикул "+code} onDismiss={()=>setOpen(false)}>
      <img src={image} alt={name||code} className="min-h-0 w-full rounded-xl bg-[#F4F5F7] object-contain max-h-[58dvh]"/>
      <div className="flex items-start justify-between gap-3 overflow-auto text-sm font-semibold">
        <span className="break-words">{name||code}</span>
        <b className="shrink-0">{value}</b>
      </div>
    </ProductDialog>}
  </>;
}

function RemainingProducts({items,byCode,total,metric,format,onDismiss}) {
  const [query,setQuery]=useState("");
  const term=query.trim().toLocaleLowerCase("ru");
  const matches=items.filter(({code})=>(code+" "+(byCode.get(code)?.name||"")).toLocaleLowerCase("ru").includes(term));
  const subtotal=matches.reduce((sum,item)=>sum==null||item[metric]==null?null:sum+item[metric],0);
  return <ProductDialog title="Остальные товары" onDismiss={onDismiss}>
    <label className="flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-[#F5F6F8] px-3 text-[#626879] focus-within:ring-1 focus-within:ring-[#B8C6DA]">
      <Search size={16} aria-hidden="true"/>
      <input type="search" value={query} aria-label="Поиск остальных товаров" placeholder="Название или артикул"
        onChange={event=>setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-[#1E2024] outline-none"/>
    </label>
    <ol className="min-h-0 divide-y divide-[#F4F5F7] overflow-y-auto overscroll-contain">
      {matches.map(item=>{
        const product=byCode.get(item.code);
        return <li key={item.code} className="flex items-center gap-2.5 py-1.5">
          <ProductPhoto code={item.code} value={format(item[metric])} image={product?.image} name={product?.name}/>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-x-2 break-all text-[11px] text-[#626879]">
              <span>{item.code}</span>
              {total>0&&item[metric]!=null&&<span title={metric==="cents"?"Доля суммы заказов":"Доля всех заказанных единиц в выборке"}>{share.format(item[metric]/total)}</span>}
            </div>
            <div className="truncate font-semibold" title={product?.name}>{product?.name||"Без названия"}</div>
          </div>
          <b className="shrink-0">{format(item[metric])}</b>
        </li>;
      })}
    </ol>
    {!matches.length&&<p className="py-4 text-center text-[#626879]">Товары не найдены</p>}
    <div aria-live="polite" className="flex shrink-0 justify-between border-t border-[#E1E4EA] pt-3">
      <span className="text-[#626879]">Артикулов · {matches.length}</span>
      <b>{format(subtotal)}</b>
    </div>
  </ProductDialog>;
}

export default function OzonOrderedProducts({ranking,metric,format,total,byCode}) {
  const {top,remaining,other}=ranking;
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState(null);
  const trigger=useRef(null);
  const detailId=useId();
  const active=top.find(item=>item.code===selected);
  const activeProduct=active&&byCode.get(active.code);
  const compact=value=>metric==="cents"&&value>=100000?thousands.format(value/100000)+"к":format(value);
  function closeDetail(){
    setSelected(null);
    trigger.current?.focus({preventScroll:true});
  }
  return <>
    <div className="order-showcase mt-3">
      <ol aria-label="Лидеры по заказам" className="grid gap-y-3">
        {top.map(item=>{
          const {code}=item;
          const value=format(item[metric]);
          const product=byCode.get(code);
          const label=[code,product?.name,value].filter(Boolean).join(" · ");
          return <li key={code} className="min-w-0">
            <button type="button" className="flex w-full flex-col items-center gap-0.5 rounded-[9px]"
              title={label} aria-label={label} aria-expanded={selected===code} aria-controls={detailId}
              onClick={event=>{
                trigger.current=event.currentTarget;
                setSelected(selected===code?null:code);
              }}>
              <ShowcasePhoto image={product?.image}/>
              <b className="max-w-full text-[13px] tracking-tight [overflow-wrap:anywhere]">{compact(item[metric])}</b>
              <span className="max-w-full truncate text-[11px] font-medium text-[#626879]">{code}</span>
            </button>
          </li>;
        })}
      </ol>
      <div id={detailId} aria-live="polite">
        {active&&<div className="mt-2.5 flex items-center gap-2.5 rounded-[10px] bg-[#F4F5F7] p-2.5">
          <ProductPhoto large code={active.code} image={activeProduct?.image} name={activeProduct?.name} value={format(active[metric])}/>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="mb-1 text-[11px] text-[#626879]">{active.code} · <b>{format(active[metric])}</b>
              {total>0&&active[metric]!=null&&" · "+share.format(active[metric]/total)+(metric==="cents"?" от суммы заказов":" от заказанных единиц")}
            </div>
            <div className="font-semibold">{activeProduct?.name||"Без названия"}</div>
          </div>
          <button type="button" aria-label="Скрыть подробности" className="task-action-icon shrink-0 rounded-lg" onClick={closeDetail}>
            <X size={16} aria-hidden="true"/>
          </button>
        </div>}
      </div>
    </div>
    {remaining.length>0&&<button type="button" aria-haspopup="dialog" className="mt-3 flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-1 py-1 rounded-[10px] bg-[#F4F5F7] px-2.5 text-left font-semibold hover:bg-[#EAF2FE] hover:text-[#275D9C]"
      onClick={()=>setOpen(true)}>
      Остальные товары
      <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#626879]">{remaining.length} арт.</span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        <b title={format(other)}>{compact(other)}</b>
        <ChevronRight size={16} aria-hidden="true"/>
      </span>
    </button>}
    {open&&<RemainingProducts items={remaining} metric={metric} format={format} byCode={byCode} total={total} onDismiss={()=>setOpen(false)}/>}
  </>;
}
