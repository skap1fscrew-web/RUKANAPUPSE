import {useEffect,useState} from 'react';
import {taxEntities,taxRegimes} from '../../server/tax-entities.mjs';
import {historyDay} from './historyPolicy';
import {timewebClient} from './timewebClient';
export function useCalculatorTax(project,market,enabled){
 const owner=market==='ym'
  ? taxEntities.find(entity=>project==='droprise'&&entity.id==='moskvin')
  : taxEntities.find(entity=>entity[market]?.project===project);
 const month=historyDay().slice(0,7);
 const [tax,setTax]=useState(null);
 useEffect(()=>{
  if(!enabled||!owner)return;
  let controller;
  const load=()=>{
   controller?.abort();
   const request=new AbortController();
   controller=request;
   timewebClient.loadTaxSettings(month,request.signal).then(result=>{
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
