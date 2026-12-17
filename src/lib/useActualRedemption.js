import {useEffect,useState} from "react";

export function useActualRedemption(project,from,to,enabled,retry=0) {
  const key=enabled?new URLSearchParams({project,from,to}).toString():null;
  const [state,set]=useState(null);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    async function read(){
      try {
        const response=await fetch("/api/ozon-actual-redemption?"+key,{signal:controller.signal,cache:"no-store"});
        if(!response.ok)throw Error();
        const {report}=await response.json();
        if(!controller.signal.aborted)set({key,report});
      } catch {
        if(!controller.signal.aborted)set({key,report:null});
      }
    }
    void read();
    return ()=>controller.abort();
  },[key,retry]);
  return key && state?.key===key?state.report:null;
}

export const actualPercent=item=>item?.percent==null?"—":item.percent.toLocaleString("ru-RU",{maximumFractionDigits:2})+"%";
export function actualReason(item){
  if(!item)return "Недостаточно данных";
  if(item.unknown)return "Есть операции с неясной причиной возврата";
  if(item.net<0)return "Возвратов больше, чем выкупов";
  if(!item.decisions)return "Нет выкупов и отказов";
  return "";
}
export const actualFormula=item=>actualReason(item) ||
  `(${item.sold} выкуплено − ${item.returned} возвращено) / (${item.sold} выкуплено + ${item.refused} отказов) × 100 = ${actualPercent(item)}`;
