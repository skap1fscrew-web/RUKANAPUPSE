import {useEffect,useLayoutEffect,useRef,useState,useId} from 'react';
import {createPortal} from 'react-dom';
import {X,ChevronRight} from 'lucide-react';
import {yandexEconomics} from './lib/yandexEconomics';
import './OzonMiniCalculator.css';
const rub=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ru-RU')+' ₽':'—';
const pct=n=>Number.isFinite(n)?Math.round(n)+'%':'—';
export default function YandexMiniCalculator({project,product,anchor,onClose}){
 const[draft,setDraft]=useState(()=>({...product,acquiringYm:product.acquiringYm??'1.6',taxRateYm:product.taxRateYm??product.taxRate??'8',drrYm:product.drrYm??'',ymLogisticsMode:product.ymLogisticsMode??'manual'})),[details,setDetails]=useState(false),[position,setPosition]=useState({left:8,top:8,maxHeight:600,width:360,stacked:false});
 const latestPrice=useRef(draft.priceYm);latestPrice.current=draft.priceYm;
 const panel=useRef(null),detailsToggle=useRef(null),dirty=useRef(new Set()),detailsId=useId();
 const[context,setContext]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const[tariffLoading,setTariffLoading]=useState(false),[tariffError,setTariffError]=useState('');
 const tariff=async(price)=>{if(!(Number(price)>0))return;setTariffLoading(true);setTariffError('');try{const r=await fetch(`/api/yandex-commission?${new URLSearchParams({project,code:product.code,price:String(price)})}`,{credentials:'include'}),d=await r.json();if(!r.ok)throw Error(d.error||'Тариф ЯМ недоступен');if(!dirty.current.has('commissionYm')&&Number(latestPrice.current)===Number(price)){setDraft(p=>({...p,commissionYm:String(d.percent)}));setContext(c=>({...c,commission:{value:d.percent,day:d.updatedAt.slice(0,10)}}));}}catch(e){setTariffError(e.message);}finally{setTariffLoading(false);}};
 const edit=(key,value)=>{dirty.current.add(key);setDraft(previous=>({...previous,[key]:value,...(key==='priceYm'&&!dirty.current.has('commissionYm')?{commissionYm:''}:{})}));};
 const close=()=>{onClose();anchor?.focus();};
 useEffect(()=>{const controller=new AbortController();fetch(`/api/yandex-calculator-context?${new URLSearchParams({project,code:product.code})}`,{credentials:'include',signal:controller.signal}).then(async r=>{if(!r.ok)throw Error('Не удалось прочитать РНП ЯМ');return r.json();}).then(data=>{if(controller.signal.aborted)return;setContext(data);setDraft(previous=>{const next={...previous};for(const[key,source]of[['priceYm','price'],['cost','cost'],['sppYm','spp'],['drrYm','drr'],['commissionYm','commission'],['logisticsManualYm','logistics']])if(!dirty.current.has(key)&&data[source]?.value!=null){next[key]=String(Math.round(data[source].value*100)/100);if(key==='logisticsManualYm'&&!dirty.current.has('ymLogisticsMode'))next.ymLogisticsMode='manual';}return next;});}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[project,product.code]);
 useEffect(()=>{if(loading||dirty.current.has('commissionYm')||!(Number(draft.priceYm)>0))return;const timer=setTimeout(()=>void tariff(draft.priceYm),600);return()=>clearTimeout(timer);},[draft.priceYm,loading]);
 useLayoutEffect(()=>{
  const place=()=>{if(!panel.current||!anchor)return;const z=parseFloat(getComputedStyle(document.documentElement).zoom)||1,rect=anchor.getBoundingClientRect(),box=panel.current.getBoundingClientRect(),height=box.height/z,vw=innerWidth/z,vh=innerHeight/z,width=Math.min(details?680:360,vw-16);let left=rect.right/z+10;if(left+width>vw-8)left=rect.left/z-width-10;const next={left:Math.max(8,Math.min(left,vw-width-8)),top:Math.max(8,Math.min(rect.top/z-100,vh-height-8)),maxHeight:vh-16,width,stacked:details&&vw<636};setPosition(old=>Object.keys(next).every(key=>old[key]===next[key])?old:next);};
  place();const observer=new ResizeObserver(place);observer.observe(panel.current);window.addEventListener('resize',place);window.addEventListener('scroll',place,true);return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
 },[anchor,details]);
 useEffect(()=>{panel.current?.querySelector('input')?.focus({preventScroll:true});},[]);
 useEffect(()=>{const outside=e=>{if(!panel.current?.contains(e.target)&&!anchor?.contains(e.target))onClose();};const escape=e=>{if(e.key==='Escape'){e.stopPropagation();close();}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[anchor,onClose]);
 const calc=yandexEconomics(draft),valid=calc.valid&&['priceYm','cost','sppYm','drrYm','commissionYm','acquiringYm','taxRateYm'].every(k=>draft[k]!=null&&String(draft[k]).trim()!==''&&Number.isFinite(Number(String(draft[k]).replace(',','.')))),manual=draft.ymLogisticsMode==='manual',{stacked,...panelStyle}=position;
 const sourceMap={priceYm:'price',cost:'cost',sppYm:'spp',drrYm:'drr',commissionYm:'commission',logisticsManualYm:'logistics'};
 const source=key=>{if(dirty.current.has(key))return 'Вручную';if(loading)return '…';const value=context?.[sourceMap[key]];if(value?.value==null)return 'Из карточки';return value.day?value.day.slice(8,10)+'.'+value.day.slice(5,7)+(value.uncertain?' ≈':''):value.days+'/14';};
 const field=(label,key,unit='%',hint)=> <label className="oz-mini-label" key={key}><span className="oz-mini-label-row" title={hint}>{label}{sourceMap[key]&&<span className="oz-mini-source">{source(key)}</span>}</span><span className="oz-mini-input-wrap"><input aria-label={label} inputMode="decimal" value={draft[key]??''} onChange={e=>edit(key,e.target.value)} placeholder="—" className={key==='cost'&&context?.cost?.uncertain&&!dirty.current.has(key)?'oz-mini-uncertain':''}/><span>{unit}</span></span></label>;
 return createPortal(<section ref={panel} className={'oz-mini'+(stacked?' oz-mini-stacked':'')} role="dialog" aria-label={`Калькулятор Яндекс Маркета · ${product.code}`} style={{...panelStyle,'--oz-mini-max-height':`${position.maxHeight}px`}}>
  <div className="oz-mini-primary">
   <header className="oz-mini-head"><h3>Калькулятор ЯМ · FBY</h3><button className="oz-mini-icon" aria-label="Закрыть калькулятор" onClick={close}><X size={14}/></button></header>
   <div className="oz-mini-sub" title={product.name}>{product.code} · {product.name}</div>
   <div className="oz-mini-period"><span>{loading?"Загрузка РНП ЯМ…":error||"ИП Москвин · ЯМ"}</span>{context?.from&&<span>{context.from.slice(8,10)}.{context.from.slice(5,7)}–{context.to.slice(8,10)}.{context.to.slice(5,7)}</span>}</div>
   <div className="oz-mini-grid">{field('Цена','priceYm','₽')}{field('Себестоимость','cost','₽')}{field('Скидка МП','sppYm')}{field('ДРР','drrYm')}</div>
   {context?.drr?.reason&&<div className="oz-mini-period" title={context.drr.reason}>ДРР укажите вручную: реклама общего кабинета не разделена по ИП.</div>}<div className="oz-mini-after"><span>После скидки МП</span><output>{rub(calc.afterSpp)}</output></div>
   <div className="oz-mini-results" aria-live="polite">{[['Чистая прибыль',valid?rub(calc.profit):'—'],['Рентабельность',valid?pct(calc.roi):'—'],['Маржа',valid?pct(calc.margin):'—']].map(([label,value])=><div key={label}><span>{label}</span><strong className={valid&&calc.profit<0?'oz-mini-loss':''}>{value}</strong></div>)}</div>
   <div className="oz-mini-target-label">Цена для рентабельности</div><div className="oz-mini-targets">{(project==='droprise'?[20,35,50]:[35,50,75,100,125]).map(roi=>{const value=calc.targetPrice(roi/100);return <button key={roi} disabled={!valid||!Number.isFinite(value)} onClick={()=>edit('priceYm',String(Math.ceil(value)))} title="Подставить цену в калькулятор"><span>{roi}%</span><b>{valid?rub(value):'—'}</b></button>;})}</div>
   <button ref={detailsToggle} className="oz-mini-details-toggle" aria-expanded={details} aria-controls={detailsId} onClick={()=>setDetails(!details)}><span>Параметры расчёта</span><ChevronRight size={14} style={{transform:details?'rotate(180deg)':undefined}}/></button>
  </div>
  {details&&<aside id={detailsId} className="oz-mini-detail-body" aria-label="Параметры расчёта справа"><div className="oz-mini-head"><h4>ПАРАМЕТРЫ РАСЧЁТА</h4><button className="oz-mini-icon" aria-label="Скрыть параметры" onClick={()=>{setDetails(false);detailsToggle.current?.focus();}}><X size={14}/></button></div>
   {field('Комиссия ЯМ','commissionYm')}<button className="oz-mini-details-toggle" disabled={tariffLoading} onClick={()=>tariff(draft.priceYm)}>{tariffLoading?'Загрузка тарифа…':'Тариф FBY при этой цене'}</button>{tariffError&&<p className="oz-mini-period">{tariffError}</p>}
   <div className="oz-mini-rule"/>
   <div className="oz-mini-modes">{[['manual','Итоговая'],['calc','По выкупу']].map(([mode,label])=><button key={mode} aria-pressed={(manual?'manual':'calc')===mode} onClick={()=>edit('ymLogisticsMode',mode)}>{label}</button>)}</div>
   {manual?field('Итоговая логистика','logisticsManualYm','₽'):<>{<div className="oz-mini-log-result"><span>5% цены, не более 1 000 ₽</span><b>{rub(calc.baseLogistics)}</b></div>}{field('Последняя миля','lastMileYm','₽')}{field('% выкупа','buybackYm')}</>}
   <div className="oz-mini-log-result" title={context?.logistics?.basis}><span>Итоговая логистика</span><b>{rub(calc.logistics)}</b></div>
   <div className="oz-mini-rule"/>
   {field('Эквайринг','acquiringYm','%','От цены до скидки МП')}{field('Налог','taxRateYm','%','От цены после скидки МП')}
  </aside>}
 </section>,document.body);
}
