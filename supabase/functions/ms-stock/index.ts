import {serve} from 'https://deno.land/std@0.177.0/http/server.ts';
import {collectMsStock} from './stock.ts';
import {OWN_WAREHOUSES} from '../../../src/lib/projectStock.js';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,'Content-Type':'application/json'}});
serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 try{const body=await req.json();if(!body?.token)return json({error:'Нужен токен МойСклад'},400);
  if(!Object.hasOwn(OWN_WAREHOUSES,body.project))return json({error:'Укажите проект: melori или droprise'},400);
  const warehouse=OWN_WAREHOUSES[body.project as keyof typeof OWN_WAREHOUSES];
  if(body.storeId&&body.storeId!==warehouse.id)return json({error:'Склад не соответствует проекту'},400);
  return json(await collectMsStock(String(body.token),body.project,Array.isArray(body.codes)?body.codes:[]));
 }catch(error){const code=/^MS_[A-Z_0-9]+$/.test(error.message)?error.message:'MS_FAILED';return json({error:'Не удалось загрузить остатки выбранного склада: '+code},502);}
});
