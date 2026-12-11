import {useEffect,useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {wbEconomics} from './lib/wbEconomics';
import {taxEntities,taxRegimes} from '../server/tax-entities.mjs';
import {historyDay} from './lib/historyPolicy';
import {isTimeweb,supabase} from './lib/supabase';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import {useRnpCalculatorRefresh} from './lib/useRnpCalculatorRefresh';
import CalculatorFrame, {CalculatorField, CalculatorParameters, CalculatorResults, calculatorFieldSource} from './CalculatorFrame';
const rnpFields={price:'price',cost:'cost',spp:'spp',drr:'drr',logisticsManualWb:'logistics',commission:'commission'};
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';

function useWbTaxRate(project,enabled){
 const owner=taxEntities.find(({wb})=>wb?.project===project);
 const month=historyDay().slice(0,7);
 const [tax,setTax]=useState(null);
 useEffect(()=>{
  if(!enabled||!owner)return;
  let controller;
  const load=()=>{
   controller?.abort();
   const request=new AbortController();
   controller=request;
   supabase.loadTaxSettings(month,request.signal).then(result=>{
    if(request.signal.aborted)return;
    const rates=result?.[owner.id];
    const hint=[owner.name,month].join(' · ');
    if(!['usn-income','ausn-income'].includes(rates?.regime)){
     setTax({hint:hint+' · Укажите ставку для расчёта вручную'});
     return;
    }
    const value=String(Number((rates.rate+rates.vatRate).toFixed(8)));
    const description=taxRegimes[rates.regime]+' '+rates.rate+'%'+(rates.vatRate>0?' + НДС '+rates.vatRate+'%':'');
    setTax({value,hint:hint+' · '+description});
   }).catch(()=>{
    if(!request.signal.aborted)setTax({hint:'Не удалось загрузить налоговую ставку ИП'});
   });
  };
  load();
  window.addEventListener('ozon-rnp-tax-saved',load);
  return ()=>{
   controller?.abort();
   window.removeEventListener('ozon-rnp-tax-saved',load);
  };
 },[enabled,month,owner]);
 return tax;
}

export default function WbMiniCalculator({project,product,draftKey,anchor,onClose,embedded=false,manualOnly=false,initialDetails=false}){
 const useConfiguredTax=!manualOnly&&isTimeweb;
 const configuredTax=useWbTaxRate(project,useConfiguredTax);
 const calculator=useCalculatorDraft(
  () => manualOnly ? {wbLogisticsMode:'manual'} : {
   ...product,taxRate:useConfiguredTax?undefined:product.taxRate,wbLogisticsMode:product.wbLogisticsMode??'manual',
  },draftKey,
 );
 const {draft,sources,edit}=calculator;
 const taxRate=draft.taxRate??configuredTax?.value;
 const taxHint=useConfiguredTax&&draft.taxRate==null?configuredTax?.hint:'От цены после СПП';
 const refreshState=useRnpCalculatorRefresh({
  marketplace:'wb',project,code:product.code,fields:rnpFields,calculator,enabled:!manualOnly,
 });
 const [details,setDetails]=useState(initialDetails);
 const detailsToggle=useRef(null),detailsId=useId();
 const calc=wbEconomics({...draft,taxRate}),manual=draft.wbLogisticsMode==='manual';
 const field=(label,key,unit='%',hint)=>{
  const provenance=calculatorFieldSource(sources[key]);
  return <CalculatorField key={key} embedded={embedded} label={label} unit={unit} value={key==='taxRate'?taxRate:draft[key]}
    onChange={value=>edit(key,value)} {...provenance} hint={provenance.hint||hint}/>;
 };
 return <CalculatorFrame embedded={embedded} title="Калькулятор Wildberries" product={product} anchor={anchor} onClose={onClose} expanded={details} refreshState={refreshState}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия WB','commission','%',refreshState?.commissionHint)}
   </>}
   logistics={<>
   <div className="oz-mini-modes ap-segments" role="group" aria-label="Расчёт логистики">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('wbLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualWb','₽'):<>{field('Базовая логистика','logistics','₽')}{field('Коэффициент склада','whCoeff')}{field('% выкупа','buyback')}</>}
   {(!embedded||!manual)&&<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiring','%','От цены до СПП')}{field('Налог','taxRate','%',taxHint)}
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
