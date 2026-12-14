import React,{useEffect,useRef,useState} from "react";
import {ChevronRight,Image as ImageIcon,Search,X} from "lucide-react";

const share=new Intl.NumberFormat("ru-RU",{style:"percent",minimumFractionDigits:1,maximumFractionDigits:1});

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

function ProductPhoto({image,code,name,value}) {
  const [failed,setFailed]=useState(null);
  const [open,setOpen]=useState(false);
  const size="h-11 w-[33px] shrink-0 overflow-hidden rounded-md bg-[#F4F5F7]";
  if(!image||failed===image)return <span className={size+" grid place-items-center text-[#626879]"} aria-label="Нет фотографии">
    <ImageIcon size={16} aria-hidden="true"/>
  </span>;
  return <>
    <button type="button" aria-label={"Увеличить фото "+code} aria-haspopup="dialog"
      className={size+" cursor-zoom-in hover:brightness-95"} onClick={()=>setOpen(true)}>
      <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" onError={()=>setFailed(image)}/>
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
  const max=top[0]?.[metric];
  const [open,setOpen]=useState(false);
  return <>
    <ol className="mt-2 space-y-1.5">
      {top.map(item=>{
        const {code}=item;
        const value=format(item[metric]);
        const product=byCode.get(code);
        const name=product?.name;
        return <li key={code} className="flex items-center gap-2.5">
          <ProductPhoto code={code} value={value} image={product?.image} name={name}/>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="max-w-[35%] shrink-0 truncate text-[11px] font-medium text-[#626879]" title={code}>{code}</span>
              <span className="min-w-0 flex-1 truncate font-semibold" title={name}>{name!==code?name:null}</span>
              <b className="shrink-0 text-[13px]">{value}</b>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-1 rounded-full bg-[#F4F5F7]">
              <div className="h-full rounded-full bg-[#166BD3]" style={{width:(max>0?100*item[metric]/max:0)+"%"}}/>
            </div>
          </div>
        </li>;
      })}
    </ol>
    {remaining.length>0&&<button type="button" aria-haspopup="dialog" className="mt-3 flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-1 py-1 rounded-[10px] bg-[#F4F5F7] px-2.5 text-left font-semibold hover:bg-[#EAF2FE] hover:text-[#275D9C]"
      onClick={()=>setOpen(true)}>
      Остальные товары
      <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#626879]">{remaining.length} арт.</span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        <b>{format(other)}</b>
        <ChevronRight size={16} aria-hidden="true"/>
      </span>
    </button>}
    {open&&<RemainingProducts items={remaining} metric={metric} format={format} byCode={byCode} total={total} onDismiss={()=>setOpen(false)}/>}
  </>;
}
