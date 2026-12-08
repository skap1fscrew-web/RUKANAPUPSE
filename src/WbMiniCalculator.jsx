import {useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {wbEconomics} from './lib/wbEconomics';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import {useRnpCalculatorRefresh} from './lib/useRnpCalculatorRefresh';
import CalculatorFrame, {CalculatorField, CalculatorParameters, CalculatorResults, calculatorFieldSource} from './CalculatorFrame';
const rnpFields={price:'price',cost:'cost',spp:'spp',drr:'drr',logisticsManualWb:'logistics',commission:'commission'};
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
export default function WbMiniCalculator({project,product,draftKey,anchor,onClose,embedded=false,manualOnly=false,initialDetails=false}){
 const calculator=useCalculatorDraft(
  () => manualOnly ? {wbLogisticsMode:'manual'} : {...product,wbLogisticsMode:product.wbLogisticsMode??'manual'},
  draftKey,
 );
 const {draft,sources,edit}=calculator;
 const refreshState=useRnpCalculatorRefresh({
  marketplace:'wb',project,code:product.code,fields:rnpFields,calculator,enabled:!manualOnly,
 });
 const [details,setDetails]=useState(initialDetails);
 const detailsToggle=useRef(null),detailsId=useId();
 const calc=wbEconomics(draft),manual=draft.wbLogisticsMode==='manual';
 const field=(label,key,unit='%',hint)=>{
  const provenance=calculatorFieldSource(sources[key]);
  return <CalculatorField key={key} embedded={embedded} label={label} unit={unit} value={draft[key]}
    onChange={value=>edit(key,value)} {...provenance} hint={provenance.hint||hint}/>;
 };
 return <CalculatorFrame embedded={embedded} title="Калькулятор Wildberries" product={product} anchor={anchor} onClose={onClose} expanded={details} refreshState={refreshState}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия WB','commission','%',refreshState?.commissionHint)}
   </>}
   logistics={<>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('wbLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualWb','₽'):<>{field('Базовая логистика','logistics','₽')}{field('Коэффициент склада','whCoeff')}{field('% выкупа','buyback')}</>}
   {(!embedded||!manual)&&<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiring','%','От цены до СПП')}{field('Налог','taxRate','%','От цены после СПП')}
   </>}/>}>
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">{field('Цена','price','₽')}{field('Себестоимость','cost','₽')}{field('СПП','spp')}{field('ДРР','drr')}</div>
   <div className="oz-mini-after"><span>После СПП</span><output>{rub(calc.afterSpp)}</output></div>
    </div>
    <CalculatorResults calc={calc} />
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!calc.valid||!Number.isFinite(value)} onClick={()=>edit('price',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{calc.valid?rub(value):'—'}</b></button>;})}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
