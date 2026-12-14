// WB Statistics: одно чтение периода для заказов и сумм, без повторного запроса на каждый день.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json = (body: unknown, status=200, headers={}) => new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json",...headers}});
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
serve(async req => {
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try {
  const {apiKey,dateFrom,day,dateTo,nmIds=[],includeSums=false,sellerOnly=false}=await req.json();
  const today=new Date(Date.now()+3*3600000).toISOString().slice(0,10),from=dateFrom||day,to=day||dateTo||today;
  if(!apiKey||!dayPattern.test(from||"")||!dayPattern.test(to)||from>to||to>today||Date.parse(to)-Date.parse(from)>92*86400000||!Array.isArray(nmIds))return json({error:"Нужны ключ и корректный период WB"},400);
  const ids=[...new Set(nmIds.map(Number).filter(n=>Number.isSafeInteger(n)&&n>0))];
  const url=new URL("https://statistics-api.wildberries.ru/api/v1/supplier/orders");url.searchParams.set("dateFrom",from);url.searchParams.set("flag",day?"1":"0");
  const response=await fetch(url,{headers:{Authorization:apiKey},signal:AbortSignal.timeout(60000)});
  if(!response.ok)return json({error:`WB API ${response.status}`},response.status,response.headers.get("Retry-After")?{"Retry-After":response.headers.get("Retry-After")}:{});
  const rows=await response.json();
  if(!Array.isArray(rows)||(!day&&rows.length>=80000))return json({error:"Неполный ответ WB; уменьшите период загрузки"},502);
  const counts:Record<string,number>={},sums:Record<string,number>={};
  for(const id of ids)for(let ms=Date.parse(from);ms<=Date.parse(to);ms+=86400000){const key=`${id}:${new Date(ms).toISOString().slice(0,10)}`;counts[key]=0;sums[key]=0;sums[key+":n"]=0;sums[key+":fn"]=0;}
  for(const row of rows){
   const date=String(row.date||"").slice(0,10);if(!dayPattern.test(date)||date<from||date>to||row.isCancel)continue;
   const amount=sellerOnly?row.priceWithDisc:(row.priceWithDisc??row.finishedPrice),sum=amount==null?NaN:Number(amount),finished=Number(row.finishedPrice);
   for(const alias of new Set((sellerOnly?[row.nmId]:[row.supplierArticle,row.nmId]).filter(x=>x!=null&&String(x).trim()).map(String))){
    const key=`${alias}:${date}`;counts[key]=(counts[key]||0)+1;
    if(Number.isFinite(sum)){sums[key]=Math.round(((sums[key]||0)+sum)*100)/100;sums[key+":n"]=(sums[key+":n"]||0)+1;if(row.finishedPrice!=null&&Number.isFinite(finished)){sums[key+":f"]=Math.round(((sums[key+":f"]||0)+finished)*100)/100;sums[key+":fn"]=(sums[key+":fn"]||0)+1;}}
   }
  }
  return json(includeSums?{counts,sums,from,to}:counts);
 }catch{return json({error:"Не удалось загрузить заказы WB"},502);}
});
