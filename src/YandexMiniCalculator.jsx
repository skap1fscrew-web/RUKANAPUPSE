import {useEffect,useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {yandexEconomics} from './lib/yandexEconomics';
import {useCalculatorDraft} from './lib/useCalculatorDraft';
import {calculatorTariffPrice,loadCalculatorCommission} from './lib/calculatorCommission';
import {useRnpCalculatorRefresh} from './lib/useRnpCalculatorRefresh';
import CalculatorFrame, {CalculatorField, CalculatorParameters, CalculatorResults, calculatorFieldSource} from './CalculatorFrame';
const rnpFields={priceYm:'price',cost:'cost',sppYm:'spp',drrYm:'drr',logisticsManualYm:'logistics',commissionYm:'commission'};
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
export default function YandexMiniCalculator({project,product,draftKey,anchor,onClose,embedded=false,manualOnly=false,initialDetails=false}){
 const calculator=useCalculatorDraft(()=>manualOnly
  ? {ymLogisticsMode:'manual'}
  : {...product,acquiringYm:product.acquiringYm??'1.6',taxRateYm:product.taxRateYm??product.taxRate??'8',drrYm:product.drrYm??'',ymLogisticsMode:product.ymLogisticsMode??'manual'},draftKey);
 const {draft,sources,edit}=calculator;
 const refreshState=useRnpCalculatorRefresh({
  marketplace:'ym',project,code:product.code,fields:rnpFields,calculator,enabled:!manualOnly,
 });
 const [details,setDetails]=useState(initialDetails);
 const [tariffLoading,setTariffLoading]=useState(false),[tariffError,setTariffError]=useState('');
 const detailsToggle=useRef(null),detailsId=useId();
 const tariffRequest=useRef(null);
 useEffect(()=>()=>tariffRequest.current?.abort(),[]);
 async function loadTariff(){
  const price=calculatorTariffPrice(draft.priceYm);
  const controller=new AbortController();
  tariffRequest.current=controller;
  const before=calculator.savedValues();
  setTariffLoading(true);
  setTariffError('');
  try {
   const tariff=await loadCalculatorCommission('ym',{project,code:product.code,price,signal:controller.signal});
   if(controller.signal.aborted)return;
   const current=calculator.savedValues();
   if(tariff.reason)setTariffError(tariff.reason);
   else if(current.priceYm===before.priceYm&&current.commissionYm===before.commissionYm){
    calculator.apply({commissionYm:String(tariff.value)},{commissionYm:tariff});
   }
  } catch {
   if(!controller.signal.aborted)setTariffError('Не удалось получить комиссию Яндекс Маркета');
  } finally {
   if(!controller.signal.aborted)setTariffLoading(false);
  }
 }
 const calc=yandexEconomics(draft),valid=calc.valid&&['priceYm','cost','sppYm','drrYm','commissionYm','acquiringYm','taxRateYm'].every(k=>draft[k]!=null&&String(draft[k]).trim()!==''&&Number.isFinite(Number(String(draft[k]).replace(',','.')))),manual=draft.ymLogisticsMode==='manual';
 const field=(label,key,unit='%',hint)=>{
  const provenance=calculatorFieldSource(sources[key]);
  return <CalculatorField key={key} embedded={embedded} label={label} unit={unit} value={draft[key]}
    onChange={value=>edit(key,value)} {...provenance} hint={provenance.hint||hint}/>;
 };
 return <CalculatorFrame embedded={embedded} title="Калькулятор ЯМ · FBY" label="Калькулятор Яндекс Маркета" product={product} anchor={anchor} onClose={onClose} expanded={details} refreshState={refreshState}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={manualOnly?field('Комиссия ЯМ','commissionYm'):
   <div className="oz-mini-commission-action">{field('Комиссия ЯМ','commissionYm','%',refreshState?.commissionHint)}<button className="oz-mini-details-toggle" disabled={tariffLoading||refreshState?.loading||!(calculatorTariffPrice(draft.priceYm)>0)} onClick={loadTariff}>{tariffLoading?'Загрузка тарифа…':'Тариф FBY при этой цене'}</button>{tariffError&&<p className="oz-mini-period">{tariffError}</p>}</div>}
   logistics={<>
   <div className="oz-mini-modes ap-segments" role="group" aria-label="Расчёт логистики">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('ymLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualYm','₽'):<>{<div className="oz-mini-log-result"><span>5% цены, не более 1 000 ₽</span><b>{rub(calc.baseLogistics)}</b></div>}{field('Последняя миля','lastMileYm','₽')}{field('% выкупа','buybackYm')}</>}
   {(!embedded||!manual)&&<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiringYm','%','От цены до скидки МП')}{field('Налог','taxRateYm','%','От цены после скидки МП')}
   </>}/>}>
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">{field('Цена','priceYm','₽')}{field('Себестоимость','cost','₽')}{field('Скидка МП','sppYm')}{field('ДРР','drrYm')}</div>
   <div className="oz-mini-after"><span>После скидки МП</span><output>{rub(calc.afterSpp)}</output></div>
    </div>
    <CalculatorResults calc={calc} valid={valid} />
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!valid||!Number.isFinite(value)} onClick={()=>edit('priceYm',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(value):'—'}</b></button>;})}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
