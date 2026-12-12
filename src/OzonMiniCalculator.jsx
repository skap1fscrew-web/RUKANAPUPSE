import {useRef,useState,useId} from 'react';
import {ChevronRight,SlidersHorizontal} from 'lucide-react';
import {ozonEconomics} from './lib/ozonEconomics';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import {useRnpCalculatorRefresh} from './lib/useRnpCalculatorRefresh';
import CalculatorFrame, {CalculatorField, CalculatorParameters, CalculatorResults, calculatorFieldSource} from './CalculatorFrame';

const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const rnpFields={priceOz:'price',cost:'cost',sppOz:'spp',drrOz:'drr',logisticsManualOz:'logistics',commissionOz:'commission'};
const savedFeeLimits={brandPromotionOz:100,starsOz:100,packagingOz:Infinity};

export default function OzonMiniCalculator({project,product,draftKey,anchor,onClose,onSaveProductFee,embedded=false,manualOnly=false,initialDetails=false}) {
 const calculator=useCalculatorDraft(()=>manualOnly
  ? {ozLogisticsMode:'manual'}
  : {...product,priceOz:'',cost:'',sppOz:'',drrOz:'',ozLogisticsMode:'manual'},draftKey);
 const {draft,sources,edit:editDraft}=calculator;
 const refreshState=useRnpCalculatorRefresh({
  marketplace:'ozon',project,code:product.code,fields:rnpFields,calculator,enabled:!manualOnly,autoLoad:!embedded,
 });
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
 const calc=ozonEconomics(draft),manual=draft.ozLogisticsMode==='manual';
 const field=(label,key,unit='%',hint)=>{
  const provenance=calculatorFieldSource(sources[key]);
  return <CalculatorField key={key} embedded={embedded} label={label} unit={unit} value={draft[key]}
    onChange={value=>edit(key,value)} {...provenance} hint={provenance.hint||hint}/>;
 };
 const missing=!String(draft.cost??'').trim()||!String(draft.sppOz??'').trim()||!String(draft.drrOz??'').trim()||!String(manual?draft.logisticsManualOz??'':draft.logisticsOz??'').trim();
 const valid=calc.valid&&!missing;
 return <CalculatorFrame embedded={embedded} compactOzon={!embedded} title="Калькулятор Ozon" product={product} anchor={anchor} onClose={onClose} expanded={details} refreshState={refreshState}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия FBO','commissionOz')}
   {refreshState?.commissionHint && <div className="oz-mini-note">{refreshState.commissionHint}</div>}
   </>}
   logistics={<>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={draft.ozLogisticsMode===mode} onClick={()=>edit('ozLogisticsMode',mode)}>{label}</button>)}</div>
   {!manual&&<>{field('Логистика','logisticsOz','₽')}{field('% выкупа','buybackOz')}</>}
   {manual?field('Итоговая логистика','logisticsManualOz','₽'):<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiringOz','%','От цены до СПП')}
   {field('Налог','taxRateOz','%','От цены после СПП')}
   {field('Продвижение бренда','brandPromotionOz','%','От цены до СПП')}
   {field('Звёздные товары','starsOz','%','От цены до СПП')}
   {field('Упаковка','packagingOz','₽')}
   </>}/>}>
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">
    {field(embedded?'Цена':'Цена до СПП','priceOz','₽')}{field('Себестоимость','cost','₽')}
    {field('СПП','sppOz')}{field('ДРР','drrOz')}
   </div>
   <div className="oz-mini-after"><span>После СПП</span><output>{String(draft.sppOz??'').trim()?rub(calc.afterSpp):'—'}</output></div>
    </div>
    <CalculatorResults calc={calc} valid={valid} compactOzon={!embedded} />
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">{embedded?'Цена для рентабельности':'Цена для целевого ROI'}</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{
    const value=calc.targetPrice(roi/100);
    const target=Math.ceil(value);
    return <button key={roi} disabled={!valid||!Number.isFinite(target)} onClick={()=>edit('priceOz',String(target))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(embedded?value:target):'—'}</b></button>;
   })}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}>{!embedded&&<SlidersHorizontal size={16}/>}<span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
