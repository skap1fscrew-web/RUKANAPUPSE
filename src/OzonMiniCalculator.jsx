import {useRef,useState,useId} from 'react';
import {ozonEconomics} from './lib/ozonEconomics';
import {useCalculatorTax} from './lib/useCalculatorTax';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import {useRnpCalculatorRefresh} from './lib/useRnpCalculatorRefresh';
import CalculatorFrame, {CalculatorDetailsToggle, CalculatorField, CalculatorParameters, CalculatorResults, CalculatorTargets, calculatorFieldSource} from './CalculatorFrame';

const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const rnpFields={priceOz:'price',cost:'cost',sppOz:'spp',drrOz:'drr',logisticsManualOz:'logistics',commissionOz:'commission'};
const savedFeeLimits={brandPromotionOz:100,starsOz:100,packagingOz:Infinity};

export default function OzonMiniCalculator({project,product,draftKey,anchor,onClose,onSaveProductFee,embedded=false,manualOnly=false,initialDetails=false}) {
 const calculator=useCalculatorDraft(()=>manualOnly
  ? {ozLogisticsMode:'manual'}
  : {...product,priceOz:'',cost:'',sppOz:'',drrOz:'',ozLogisticsMode:'manual'},draftKey);
 const {draft:raw,sources,edit:editDraft}=calculator;
 const tax=useCalculatorTax(project,'ozon',!manualOnly);
 const draft={...raw,taxRateOz:calculator.savedValues().taxRateOz??tax?.value};
 const refreshState=useRnpCalculatorRefresh({
  marketplace:'ozon',project,code:product.code,fields:rnpFields,calculator,enabled:!manualOnly,autoLoad:'all',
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
    onChange={value=>edit(key,value)} {...provenance} hint={provenance.hint||(key==='taxRateOz'&&calculator.savedValues().taxRateOz==null?tax?.hint:null)||hint}/>;
 };
 const missing=!String(draft.cost??'').trim()||!String(draft.sppOz??'').trim()||!String(draft.drrOz??'').trim()||!String(manual?draft.logisticsManualOz??'':draft.logisticsOz??'').trim();
 const valid=calc.valid&&!missing&&Boolean(String(draft.taxRateOz??'').trim());
 return <CalculatorFrame embedded={embedded} title="Калькулятор Ozon" product={product} anchor={anchor} onClose={onClose} expanded={details} refreshState={refreshState}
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
    <CalculatorResults calc={calc} valid={valid} embedded={embedded} />
   </div>
   <CalculatorTargets project={project} calc={calc} valid={valid} embedded={embedded} onChoose={value=>edit('priceOz',value)} />
   <CalculatorDetailsToggle toggleRef={detailsToggle} details={details} detailsId={detailsId} embedded={embedded} onToggle={()=>setDetails(!details)} />
 </CalculatorFrame>;
}
