import {OWN_WAREHOUSES} from '../../../src/lib/projectStock.js';
type Any=any;
const BASE='https://api.moysklad.ru/api/remap/1.2';
const idOf=(href:unknown)=>String(href||'').split('?')[0].split('/').pop()||'';
const codeOf=(value:unknown)=>String(value||'').trim().split('_')[0];
const number=(value:unknown)=>{const n=Number(value);if(value==null||!Number.isFinite(n))throw Error('MS_QUANTITY');return n;};

export async function collectMsStock(token:string,project:string,codes:unknown[],{fetcher=fetch}={}){
 const warehouse=OWN_WAREHOUSES[project as keyof typeof OWN_WAREHOUSES];if(!warehouse)throw Error('MS_PROJECT');
 const headers={Authorization:'Bearer '+token.trim(),'Accept-Encoding':'gzip',Accept:'application/json;charset=utf-8'};
 const call=async(path:string,params:Record<string,string|number>={})=>{
  const r=await fetcher(BASE+path+'?'+new URLSearchParams(Object.entries(params).map(([k,v])=>[k,String(v)])),{headers,signal:AbortSignal.timeout(45000)});
  if(!r.ok)throw Error('MS_HTTP_'+r.status);return r.json();
 };
 const store=await call('/entity/store/'+warehouse.id);if(store.id!==warehouse.id||!store.name)throw Error('MS_STORE_MISMATCH');
 const filter='store='+BASE+'/entity/store/'+warehouse.id;
 const wanted=new Set(codes.map(codeOf).filter(Boolean)),items=new Map<string,Any>(),errors:string[]=[];
 let offset=0,complete=false;
 for(let page=0;page<100;page++){
  const data=await call('/report/stock/all',{filter,groupBy:'variant',quantityMode:'all',limit:1000,offset});
  if(!Array.isArray(data.rows)||!Number.isInteger(data.meta?.size))throw Error('MS_STOCK_RESPONSE');
  for(const row of data.rows){const id=idOf(row.meta?.href);if(!id)throw Error('MS_STOCK_ID');if(!wanted.has(codeOf(row.code)))continue;if(items.has(id))throw Error('MS_STOCK_DUPLICATE');
   const stock=number(row.stock),reserve=number(row.reserve??0),inTransit=number(row.inTransit??0);
   items.set(id,{id,name:row.name||'',code:row.code||'',article:row.article||'',stock,reserve,inTransit,cost:Number(row.price||0)/100,costSrc:'report',salePrice:Number(row.salePrice||0)/100,byStore:{[warehouse.name]:{stock,reserve}}});
  }
  offset+=data.rows.length;if(offset>=data.meta.size){complete=true;break;}if(!data.rows.length)throw Error('MS_STOCK_INCOMPLETE');
 }
 if(!complete)throw Error('MS_STOCK_INCOMPLETE');
 const list=[...items.values()],needCodes=new Set(list.flatMap(x=>[x.code,codeOf(x.code)])),costs:Record<string,{p:number,d:string}>={};
 // Последняя проведённая приёмка именно физического склада проекта.
 if(list.length)try{for(let page=0;page<12;page++){
  const data=await call('/entity/supply',{filter:'applicable=true;'+filter,order:'moment,desc',limit:100,offset:page*100,expand:'positions.assortment'});
  if(!Array.isArray(data.rows))throw Error('MS_SUPPLY_RESPONSE');
  for(const receipt of data.rows)for(const pos of receipt.positions?.rows||[]){const c=String(pos.assortment?.code||'').trim();if(needCodes.has(c)&&!costs[c]&&Number(pos.price)>0)costs[c]={p:Number(pos.price)/100,d:String(receipt.moment||'').slice(0,10)};}
  if(data.rows.length<100||list.every(x=>costs[x.code]||costs[codeOf(x.code)]))break;
 }}catch{errors.push('Не удалось получить все цены приёмок выбранного склада; сохранена себестоимость отчёта МС');}
 for(const x of list){const cost=costs[x.code]||costs[codeOf(x.code)];if(cost){x.cost=cost.p;x.costSrc='supply';x.costAt=cost.d;}}
 return {v:3,project,storeId:warehouse.id,store:warehouse.name,storeApiName:store.name,updatedAt:new Date().toISOString(),stores:[warehouse.name],count:list.length,items:list,errors};
}
