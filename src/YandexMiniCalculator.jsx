import {useEffect,useRef,useState,useId} from 'react';
import {ChevronRight} from 'lucide-react';
import {yandexEconomics} from './lib/yandexEconomics';
import CalculatorFrame, {CalculatorParameters} from './CalculatorFrame';
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const pct=n=>Number.isFinite(n)?Math.round(n)+'%':'—';
export default function YandexMiniCalculator({project,product,anchor,onClose,embedded=false,initialDetails=false}){
 const[draft,setDraft]=useState(()=>({...product,acquiringYm:product.acquiringYm??'1.6',taxRateYm:product.taxRateYm??product.taxRate??'8',drrYm:product.drrYm??'',ymLogisticsMode:product.ymLogisticsMode??'manual'})),[details,setDetails]=useState(initialDetails);
 const latestPrice=useRef(draft.priceYm);latestPrice.current=draft.priceYm;
 const detailsToggle=useRef(null),dirty=useRef(new Set()),detailsId=useId();
 const[context,setContext]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const[tariffLoading,setTariffLoading]=useState(false),[tariffError,setTariffError]=useState('');
 const tariff=async(price)=>{if(!(Number(price)>0))return;setTariffLoading(true);setTariffError('');try{const r=await fetch(`/api/yandex-commission?${new URLSearchParams({project,code:product.code,price:String(price)})}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw Error(d.error||'Тариф ЯМ недоступен');if(!dirty.current.has('commissionYm')&&Number(latestPrice.current)===Number(price)){setDraft(p=>({...p,commissionYm:String(d.percent)}));setContext(c=>({...c,commission:{value:d.percent,day:d.updatedAt.slice(0,10)}}));}}catch(e){setTariffError(e.message);}finally{setTariffLoading(false);}};
 const edit=(key,value)=>{dirty.current.add(key);setDraft(previous=>({...previous,[key]:value,...(key==='priceYm'&&!dirty.current.has('commissionYm')?{commissionYm:''}:{})}));};
 useEffect(()=>{const controller=new AbortController();fetch(`/api/yandex-calculator-context?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal}).then(async r=>{if(!r.ok)throw Error('Не удалось прочитать РНП ЯМ');return r.json();}).then(data=>{if(controller.signal.aborted)return;setContext(data);setDraft(previous=>{const next={...previous};for(const[key,source]of[['priceYm','price'],['cost','cost'],['sppYm','spp'],['drrYm','drr'],['commissionYm','commission'],['logisticsManualYm','logistics']])if(!dirty.current.has(key)&&data[source]?.value!=null){next[key]=String(Math.round(data[source].value*100)/100);if(key==='logisticsManualYm'&&!dirty.current.has('ymLogisticsMode'))next.ymLogisticsMode='manual';}return next;});}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[project,product.code]);
 useEffect(()=>{if(loading||dirty.current.has('commissionYm')||!(Number(draft.priceYm)>0))return;const timer=setTimeout(()=>void tariff(draft.priceYm),600);return()=>clearTimeout(timer);},[draft.priceYm,loading]);
 const calc=yandexEconomics(draft),valid=calc.valid&&['priceYm','cost','sppYm','drrYm','commissionYm','acquiringYm','taxRateYm'].every(k=>draft[k]!=null&&String(draft[k]).trim()!==''&&Number.isFinite(Number(String(draft[k]).replace(',','.')))),manual=draft.ymLogisticsMode==='manual';
 const sourceMap={priceYm:'price',cost:'cost',sppYm:'spp',drrYm:'drr',commissionYm:'commission',logisticsManualYm:'logistics'};
 const source=key=>{if(dirty.current.has(key))return 'Вручную';if(loading)return '…';const value=context?.[sourceMap[key]];if(value?.value==null)return 'Из карточки';return value.day?value.day.slice(8,10)+'.'+value.day.slice(5,7)+(value.uncertain?' ≈':''):value.days+'/14';};
 const field=(label,key,unit='%',hint)=> <label className="oz-mini-label" key={key}><span className="oz-mini-label-row" title={hint}>{label}{sourceMap[key]&&<span className="oz-mini-source">{source(key)}</span>}</span><span className="oz-mini-input-wrap"><input aria-label={label} inputMode="decimal" value={draft[key]??''} onChange={e=>edit(key,e.target.value)} placeholder="—" className={key==='cost'&&context?.cost?.uncertain&&!dirty.current.has(key)?'oz-mini-uncertain':''}/><span>{unit}</span></span></label>;
 return <CalculatorFrame embedded={embedded} title="Калькулятор ЯМ · FBY" label="Калькулятор Яндекс Маркета" product={product} anchor={anchor} onClose={onClose} expanded={details}
  parameters={details&&<CalculatorParameters id={detailsId} embedded={embedded}
   onClose={()=>{setDetails(false);detailsToggle.current?.focus();}}
   commission={<>
   {field('Комиссия ЯМ','commissionYm')}<button className="oz-mini-details-toggle" disabled={tariffLoading} onClick={()=>tariff(draft.priceYm)}>{tariffLoading?'Загрузка тарифа…':'Тариф FBY при этой цене'}</button>{tariffError&&<p className="oz-mini-period">{tariffError}</p>}
   </>}
   logistics={<>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('ymLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualYm','₽'):<>{<div className="oz-mini-log-result"><span>5% цены, не более 1 000 ₽</span><b>{rub(calc.baseLogistics)}</b></div>}{field('Последняя миля','lastMileYm','₽')}{field('% выкупа','buybackYm')}</>}
   {(!embedded||!manual)&&<div className="oz-mini-log-result" title={context?.logistics?.basis}><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>}
   </>}
   fees={<>
   {field('Эквайринг','acquiringYm','%','От цены до скидки МП')}{field('Налог','taxRateYm','%','От цены после скидки МП')}
   </>}/>}>
   <div className="oz-mini-period"><span>{loading?"Загрузка РНП ЯМ…":error||"ИП Москвин · ЯМ"}</span>{context?.from&&<span>{context.from.slice(8,10)}.{context.from.slice(5,7)}–{context.to.slice(8,10)}.{context.to.slice(5,7)}</span>}</div>
   <div className="oz-mini-overview">
    <div className="oz-mini-inputs">
   <div className="oz-mini-grid">{field('Цена','priceYm','₽')}{field('Себестоимость','cost','₽')}{field('Скидка МП','sppYm')}{field('ДРР','drrYm')}</div>
   {context?.drr?.reason&&<div className="oz-mini-period" title={context.drr.reason}>ДРР укажите вручную: реклама общего кабинета не разделена по ИП.</div>}<div className="oz-mini-after"><span>После скидки МП</span><output>{rub(calc.afterSpp)}</output></div>
    </div>
   <div className="oz-mini-results" aria-live="polite">{[['Чистая прибыль',valid?rub(calc.profit):'—'],['Рентабельность',valid?pct(calc.roi):'—'],['Маржа',valid?pct(calc.margin):'—']].map(([label,value])=><div key={label}><span>{label}</span><strong className={value==='—'?'oz-mini-no-result':valid&&calc.profit<0?'oz-mini-loss':''}>{value}</strong></div>)}</div>
   </div>
   <div className="oz-mini-target-section">
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!valid||!Number.isFinite(value)} onClick={()=>edit('priceYm',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(value):'—'}</b></button>;})}</div>
   </div>
   <button ref={detailsToggle} type="button" className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:embedded?(details?'rotate(-90deg)':'rotate(90deg)'):details?'rotate(180deg)':undefined}}/></button>
 </CalculatorFrame>;
}
