import {useEffect,useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {wbEconomics} from './lib/wbEconomics';
import CalculatorFrame, {CalculatorParameters} from './CalculatorFrame';
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const pct=n=>Number.isFinite(n)?Math.round(n)+'%':'—';
export default function WbMiniCalculator({project,product,anchor,onClose,embedded=false,initialDetails=false}){
 const[draft,setDraft]=useState(()=>({...product})),[details,setDetails]=useState(initialDetails);
 const detailsToggle=useRef(null),dirty=useRef(new Set()),detailsId=useId();
 const[context,setContext]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const edit=(key,value)=>{dirty.current.add(key);setDraft(previous=>({...previous,[key]:value}));};
 useEffect(()=>{const controller=new AbortController();fetch(`/api/wb-calculator-context?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal}).then(async r=>{if(!r.ok)throw Error('Не удалось прочитать РНП WB');return r.json();}).then(data=>{if(controller.signal.aborted)return;setContext(data);setDraft(previous=>{const next={...previous};for(const[key,source]of[['price','price'],['cost','cost'],['spp','spp'],['drr','drr'],['commission','commission'],['logisticsManualWb','logistics']])if(!dirty.current.has(key)&&data[source]?.value!=null){next[key]=String(Math.round(data[source].value*100)/100);if(key==='logisticsManualWb'&&!dirty.current.has('wbLogisticsMode'))next.wbLogisticsMode='manual';}return next;});}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[project,product.code]);
 const calc=wbEconomics(draft),manual=draft.wbLogisticsMode==='manual';
 const sourceMap={price:'price',cost:'cost',spp:'spp',drr:'drr',commission:'commission',logisticsManualWb:'logistics'};
 const source=key=>{if(dirty.current.has(key))return 'Вручную';if(loading)return '…';const value=context?.[sourceMap[key]];if(value?.value==null)return 'Из карточки';return value.day?value.day.slice(8,10)+'.'+value.day.slice(5,7)+(value.uncertain?' ≈':''):value.days+'/14';};
 const field=(label,key,unit='%',hint)=> <label className="oz-mini-label" key={key}><span className="oz-mini-label-row" title={hint}>{label}{sourceMap[key]&&<span className="oz-mini-source">{source(key)}</span>}</span><span className="oz-mini-input-wrap"><input aria-label={label} inputMode="decimal" value={draft[key]??''} onChange={e=>edit(key,e.target.value)} placeholder="—" className={key==='cost'&&context?.cost?.uncertain&&!dirty.current.has(key)?'oz-mini-uncertain':''}/><span>{unit}</span></span></label>;
 return <CalculatorFrame embedded={embedded} title="Калькулятор Wildberries" product={product} anchor={anchor} onClose={onClose} expanded={details}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия WB','commission')}
   </>}
   logistics={<>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('wbLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualWb','₽'):<>{field('Базовая логистика','logistics','₽')}{field('Коэффициент склада','whCoeff')}{field('% выкупа','buyback')}</>}
   {(!embedded||!manual)&&<div className="oz-mini-log-result"><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiring','%','От цены до СПП')}{field('Налог','taxRate','%','От цены после СПП')}
   </>}/>}>
   <div className="oz-mini-period"><span>{loading?"Загрузка РНП WB…":error||"Авто из РНП WB"}</span>{context&&<span>{context.from.slice(8,10)}.{context.from.slice(5,7)}–{context.to.slice(8,10)}.{context.to.slice(5,7)}</span>}</div>
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">{field('Цена','price','₽')}{field('Себестоимость','cost','₽')}{field('СПП','spp')}{field('ДРР','drr')}</div>
   <div className="oz-mini-after"><span>После СПП</span><output>{rub(calc.afterSpp)}</output></div>
    </div>
   <div className="oz-mini-results" aria-live="polite">{[['Чистая прибыль',calc.valid?rub(calc.profit):'—'],['Рентабельность',calc.valid?pct(calc.roi):'—'],['Маржа',calc.valid?pct(calc.margin):'—']].map(([label,value])=><div key={label}><span>{label}</span><strong className={value==='—'?'oz-mini-no-result':calc.valid&&calc.profit<0?'oz-mini-loss':''}>{value}</strong></div>)}</div>
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!calc.valid||!Number.isFinite(value)} onClick={()=>edit('price',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{calc.valid?rub(value):'—'}</b></button>;})}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
