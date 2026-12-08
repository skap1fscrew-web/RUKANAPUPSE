import {useEffect,useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {ozonEconomics} from './lib/ozonEconomics';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import CalculatorFrame, {CalculatorField, CalculatorParameters, CalculatorResults} from './CalculatorFrame';

const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const date=day=>day?day.slice(8,10)+'.'+day.slice(5,7):'';
const inputValue=n=>n==null?'':String(Math.round(n*100)/100);
const savedFeeLimits={brandPromotionOz:100,starsOz:100,packagingOz:Infinity};

export default function OzonMiniCalculator({project,product,draftKey,anchor,onClose,onSaveProductFee,embedded=false,manualOnly=false,initialDetails=false}) {
 const {draft,setDraft,edit:editDraft,isEdited}=useCalculatorDraft(()=>manualOnly
  ? {ozLogisticsMode:'manual'}
  : {...product,priceOz:'',cost:'',sppOz:'',drrOz:'',logisticsManualOz:'',ozLogisticsMode:'manual'},
  manualOnly?draftKey:undefined);
 const [context,setContext]=useState(null),[loading,setLoading]=useState(!manualOnly),[error,setError]=useState('');
 const [commission,setCommission]=useState(null),[commissionError,setCommissionError]=useState('');
 const [details,setDetails]=useState(initialDetails);
 const detailsToggle=useRef(null);
 const detailsId=useId();
 const edit=(field,value)=>{
  editDraft(field,value);
  const limit=savedFeeLimits[field];
  if(limit!==undefined&&!manualOnly&&onSaveProductFee){
   const savedValue=value.trim();
   const amount=Number(savedValue.replace(',','.'));
   if(Number.isFinite(amount)&&amount>=0&&amount<=limit&&savedValue!==String(product[field]??'')){
    onSaveProductFee(field,savedValue);
   }
  }
 };
 useEffect(()=>{
  if(manualOnly)return;
  const controller=new AbortController();
  fetch(`/api/ozon-calculator-context?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal})
   .then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Не удалось загрузить историю РНП');return data;})
   .then(data=>{if(controller.signal.aborted)return;setContext(data);setDraft(previous=>{
    const next={...previous};
    for(const [field,key] of [['cost','cost'],['sppOz','spp'],['drrOz','drr'],['logisticsManualOz','logistics']])if(!isEdited(field)&&data[key]?.value!=null)next[field]=inputValue(data[key].value);
    if(!isEdited('priceOz')&&data.price?.value!=null)next.priceOz=inputValue(data.price.value);
    return next;
   });})
   .catch(err=>{if(!controller.signal.aborted)setError(err.message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  fetch(`/api/ozon-fbo-commission?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal})
   .then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Комиссия недоступна');return data;})
   .then(data=>{if(controller.signal.aborted)return;setCommission(data);if(data.percent==null)setCommissionError('У вариантов разные комиссии — укажите вручную');else if(!isEdited('commissionOz'))setDraft(previous=>({...previous,commissionOz:String(data.percent)}));})
   .catch(err=>{if(!controller.signal.aborted)setCommissionError(err.message);});
  return()=>controller.abort();
 },[project,product.code,manualOnly]);
 const calc=ozonEconomics(draft),manual=draft.ozLogisticsMode==='manual';
 const period=context?`${date(context.from)}–${date(context.to)}`:'';
 const source=(field,key)=>{
  if(isEdited(field))return 'Вручную';
  if(loading)return '…';
  const item=context?.[key];
  if(key==='price'&&item?.min!==item?.max&&item?.day&&item?.value==null)return `${date(item.day)} · разные цены`;
  if(item?.value==null)return 'Нет данных';
  if(key==='price')return date(item.day);
  if(key==='cost')return date(item.day);
  return `${item.days}/14`;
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
 const field=(label,key,unit='%',autoKey,hint)=>{
  const manualValue=isEdited(key);
  const description=manualValue?'Введено вручную для расчёта':manualOnly?hint:autoKey?sourceTitle(autoKey):hint;
  return <CalculatorField key={key} embedded={embedded} label={label} unit={unit} value={draft[key]}
    onChange={value=>edit(key,value)} hint={description} source={autoKey&&!manualOnly?source(key,autoKey):undefined}
    estimated={autoKey==='cost'&&context?.cost?.uncertain&&!manualValue}/>;
 };
 const tariffNote=commission? `Тариф Ozon · ${commission.percent??'—'}%` : 'Загружаем тариф Ozon…';
 const missing=!String(draft.cost??'').trim()||!String(draft.sppOz??'').trim()||!String(draft.drrOz??'').trim()||!String(manual?draft.logisticsManualOz??'':draft.logisticsOz??'').trim();
 const valid=calc.valid&&!missing;
 return <CalculatorFrame embedded={embedded} title="Калькулятор Ozon" product={product} anchor={anchor} onClose={onClose} expanded={details}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия FBO','commissionOz','%',null,manualOnly?undefined:commissionError||tariffNote)}
   {!manualOnly&&(!embedded||commissionError)&&<div className="oz-mini-note">{commissionError||tariffNote}</div>}
   </>}
   logistics={<>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={draft.ozLogisticsMode===mode} onClick={()=>edit('ozLogisticsMode',mode)}>{label}</button>)}</div>
   {!manual&&<>{field('Логистика','logisticsOz','₽')}{field('% выкупа','buybackOz')}</>}
   {manual?field('Итоговая логистика','logisticsManualOz','₽','logistics'):<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiringOz','%',null,'От цены до СПП')}
   {field('Налог','taxRateOz','%',null,'От цены после СПП')}
   {field('Продвижение бренда','brandPromotionOz','%',null,'От цены до СПП')}
   {field('Звёздные товары','starsOz','%',null,'От цены до СПП')}
   {field('Упаковка','packagingOz','₽')}
   </>}/>}>
   {!manualOnly&&(!embedded||loading||error)&&<div className="oz-mini-period" title={loading?'Загружаем данные РНП':error||`Средние за ${period}, без текущего дня. Последние даты цены и себестоимости указаны у полей.`}><span>{loading?'Загрузка данных РНП…':error||'Авто из РНП'}</span>{!loading&&!error&&<span>{period}</span>}</div>}
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">
    {field('Цена','priceOz','₽','price')}{field('Себестоимость','cost','₽','cost')}
    {field('СПП','sppOz','%','spp')}{field('ДРР','drrOz','%','drr')}
   </div>
   <div className="oz-mini-after"><span>После СПП</span><output>{String(draft.sppOz??'').trim()?rub(calc.afterSpp):'—'}</output></div>
    </div>
    <CalculatorResults calc={calc} valid={valid} />
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{
    const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!valid||!Number.isFinite(value)} onClick={()=>edit('priceOz',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(value):'—'}</b></button>;
   })}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
