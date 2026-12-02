import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,ChevronDown} from 'lucide-react';
import {ozonEconomics} from './lib/ozonEconomics';
import './OzonMiniCalculator.css';

const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const pct=n=>Number.isFinite(n)?Math.round(n)+'%':'—';
const date=day=>day?day.slice(8,10)+'.'+day.slice(5,7):'';
const inputValue=n=>n==null?'':String(Math.round(n*100)/100);

export default function OzonMiniCalculator({project,product,anchor,onClose}) {
 const [draft,setDraft]=useState(()=>({...product,priceOz:'',cost:'',sppOz:'',drrOz:'',logisticsManualOz:'',ozLogisticsMode:'manual'}));
 const [context,setContext]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [commission,setCommission]=useState(null),[commissionError,setCommissionError]=useState('');
 const [details,setDetails]=useState(false),[position,setPosition]=useState({left:8,top:8,maxHeight:600,width:420});
 const panel=useRef(null),dirty=useRef(new Set());
 const edit=(field,value)=>{dirty.current.add(field);setDraft(previous=>({...previous,[field]:value}));};
 const close=()=>{onClose();anchor?.focus();};
 useEffect(()=>{
  const controller=new AbortController();
  fetch(`/api/ozon-calculator-context?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal})
   .then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Не удалось загрузить историю РНП');return data;})
   .then(data=>{if(controller.signal.aborted)return;setContext(data);setDraft(previous=>{
    const next={...previous};
    for(const [field,key] of [['cost','cost'],['sppOz','spp'],['drrOz','drr'],['logisticsManualOz','logistics']])if(!dirty.current.has(field)&&data[key]?.value!=null)next[field]=inputValue(data[key].value);
    if(!dirty.current.has('priceOz')&&data.price?.value!=null)next.priceOz=inputValue(data.price.value);
    return next;
   });})
   .catch(err=>{if(!controller.signal.aborted)setError(err.message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  fetch(`/api/ozon-fbo-commission?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal})
   .then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Комиссия недоступна');return data;})
   .then(data=>{if(controller.signal.aborted)return;setCommission(data);if(data.percent==null)setCommissionError('У вариантов разные комиссии — укажите вручную');else if(!dirty.current.has('commissionOz'))setDraft(previous=>({...previous,commissionOz:String(data.percent)}));})
   .catch(err=>{if(!controller.signal.aborted)setCommissionError(err.message);});
  return()=>controller.abort();
 },[project,product.code]);
 useLayoutEffect(()=>{
  const place=()=>{
   if(!panel.current||!anchor)return;
   const z=parseFloat(getComputedStyle(document.documentElement).zoom)||1;
   const rect=anchor.getBoundingClientRect(),box=panel.current.getBoundingClientRect();
   const width=box.width/z,height=box.height/z,vw=window.innerWidth/z,vh=window.innerHeight/z;
   let left=rect.right/z+10;if(left+width>vw-8)left=rect.left/z-width-10;
   const next={left:Math.max(8,Math.min(left,vw-width-8)),top:Math.max(8,Math.min(rect.top/z-100,vh-height-8)),maxHeight:vh-16,width:Math.min(420,vw-16)};
   setPosition(old=>Object.keys(next).every(key=>old[key]===next[key])?old:next);
  };
  place();const observer=new ResizeObserver(place);observer.observe(panel.current);
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
  return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
 },[anchor]);
 useEffect(()=>{panel.current?.querySelector('input')?.focus({preventScroll:true});},[]);
 useEffect(()=>{
  const outside=e=>{if(!panel.current?.contains(e.target)&&!anchor?.contains(e.target))onClose();};
  const escape=e=>{if(e.key==='Escape'){e.stopPropagation();close();}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
 },[anchor,onClose]);
 const calc=ozonEconomics(draft),manual=draft.ozLogisticsMode==='manual';
 const period=context?`${date(context.from)}–${date(context.to)}`:'';
 const source=(field,key)=>{
  if(dirty.current.has(field))return 'Вручную';
  if(loading)return 'Загрузка…';
  const item=context?.[key];
  if(key==='price'&&item?.min!==item?.max&&item?.day&&item?.value==null)return `${date(item.day)} · разные цены`;
  if(item?.value==null)return 'Нет данных';
  if(key==='price')return date(item.day);
  if(key==='cost')return `${date(item.day)}${item.uncertain?' · предварительно':''}`;
  return `${item.days}/14 дн.`;
 };
 const sourceTitle=key=>{
  if(key==='price'){
   const item=context?.price;
   if(item?.min!==item?.max&&item?.day&&item?.value==null)return `Снимок ${item.day}: у вариантов разные цены до СПП (${rub(item.min)}–${rub(item.max)}). Укажите цену для расчёта вручную.`;
   if(item?.value==null)return 'Нет сохранённой цены до СПП. Можно ввести вручную.';
   return item.source==='snapshot'?`Последняя цена до СПП из снимка Ozon за ${item.day}. Получено ${new Date(item.capturedAt).toLocaleString('ru-RU')}.`:`Последняя цена до СПП в РНП за ${item.day}: ${rub(item.orderSum)} / ${item.orders} единиц.`;
  }
  const item=context?.[key];if(!item||item.value==null)return `Нет достаточных сохранённых данных${period?' за '+period:''}. Можно ввести вручную.`;
  if(key==='cost')return `${item.source||'Последняя себестоимость РНП'}. Дата ${item.day}. ${item.uncertain?'Предварительная себестоимость.':''}`;
  if(key==='logistics')return `${period}: ${rub(item.expenseCents/100)} / ${item.units} единиц. ${item.days} дней с начислениями. Прямая и обратная логистика уже учтены; процент выкупа повторно не применяется.`;
  if(key==='spp')return `${period}: (${rub(item.sellerSum)} − ${rub(item.buyerSum)}) / ${rub(item.sellerSum)} × 100%. ${item.days} дней с полными совпадающими данными заказов и цен покупателя.`;
  return `${period}: ${rub(item.adSpend)} рекламы / ${rub(item.orderSum)} заказов × 100%. Готовые данные за ${item.days} из 14 дней; учитываются также расходы в дни без заказов.`;
 };
 const field=(label,key,unit='%',autoKey)=> <label className="oz-mini-label" key={key}>
  <span className="oz-mini-label-row"><span>{label}</span>{autoKey&&<span className={'oz-mini-source '+(autoKey==='cost'&&context?.cost?.uncertain&&!dirty.current.has(key)?'oz-mini-uncertain':'')} title={sourceTitle(autoKey)}>{source(key,autoKey)}</span>}</span>
  <span className="oz-mini-input-wrap"><input aria-label={label} inputMode="decimal" value={draft[key]??''} onChange={e=>edit(key,e.target.value)} placeholder="—" className={autoKey==='cost'&&context?.cost?.uncertain&&!dirty.current.has(key)?'oz-mini-uncertain':''}/><span>{unit}</span></span>
 </label>;
 const missing=!String(draft.cost??'').trim()||!String(draft.sppOz??'').trim()||!String(draft.drrOz??'').trim()||!String(manual?draft.logisticsManualOz??'':draft.logisticsOz??'').trim();
 const valid=calc.valid&&!missing;
 return createPortal(<section ref={panel} className="oz-mini" role="dialog" aria-label={`Калькулятор Ozon · ${product.code}`} style={position}>
  <header className="oz-mini-head"><h3>Калькулятор Ozon</h3><button className="oz-mini-icon" aria-label="Закрыть калькулятор" onClick={close}><X size={14}/></button></header>
  <div className="oz-mini-sub" title={product.name}>{product.code} · {product.name}</div>
  <div className="oz-mini-period">{loading?'Загружаем данные РНП…':error||`Средние из РНП · ${period} · без текущего дня`}</div>
  <div className="oz-mini-grid">
   {field('Цена','priceOz','₽','price')}
   <label className="oz-mini-label"><span>После СПП</span><output>{String(draft.sppOz).trim()?rub(calc.afterSpp):'—'}</output></label>
   {field('СПП','sppOz','%','spp')}{field('ДРР','drrOz','%','drr')}
   <div className="oz-mini-full">{field('Себестоимость','cost','₽','cost')}</div>
  </div>
  <div className="oz-mini-results" aria-live="polite">{[['Чистая прибыль',valid?rub(calc.profit):'—'],['Рентабельность',valid?pct(calc.roi):'—'],['Маржа',valid?pct(calc.margin):'—']].map(([label,value])=><div key={label}><span>{label}</span><strong className={valid&&calc.profit<0?'oz-mini-loss':''}>{value}</strong></div>)}</div>
  <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{
   const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!valid||!Number.isFinite(value)} onClick={()=>edit('priceOz',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(value):'—'}</b></button>;
  })}</div>
  <button className="oz-mini-details-toggle" aria-expanded={details} onClick={()=>setDetails(!details)}><ChevronDown size={13} style={{transform:details?'rotate(180deg)':undefined}}/>Параметры расчёта</button>
  {details&&<div className="oz-mini-detail-body">
   {field('Комиссия FBO','commissionOz')}
   <div className="oz-mini-note">{commissionError||(commission?`Тариф Ozon · ${commission.percent??'—'}%`:'Загружаем тариф Ozon…')}</div>
   <div className="oz-mini-modes">{[['calc','Рассчитать логистику'],['manual','Ввести итоговую']].map(([mode,label])=><button key={mode} aria-pressed={draft.ozLogisticsMode===mode} onClick={()=>edit('ozLogisticsMode',mode)}>{label}</button>)}</div>
   {!manual&&<div className="oz-mini-grid">{field('Логистика','logisticsOz','₽')}{field('% выкупа','buybackOz')}</div>}
   {manual?field('Итоговая логистика','logisticsManualOz','₽','logistics'):<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   <div className="oz-mini-grid oz-mini-expenses">
    <div>{field('Эквайринг','acquiringOz')}<div className="oz-mini-note">От цены до СПП</div></div>
    <div>{field('Налог','taxRateOz')}<div className="oz-mini-note">От цены после СПП</div></div>
    {field('Продвижение бренда','brandPromotionOz')}{field('Звёздные товары','starsOz')}
    <div className="oz-mini-full">{field('Упаковка','packagingOz','₽')}</div>
   </div>
  </div>}
 </section>,document.body);
}
