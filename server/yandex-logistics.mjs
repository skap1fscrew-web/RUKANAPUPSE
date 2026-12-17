import {batch,financePlan,flagDay,reconcileDay,registerSource,snapshot} from './finance-history.mjs';
import {inflateRawSync} from 'node:zlib';
import {historyDay} from './history-policy.mjs';
import {YM_CLIENT,YM_CAMPAIGNS,verifyYmCampaigns} from './yandex-scope.mjs';

const BASE='https://api.partner.market.yandex.ru';
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const FILES=['delivery.json','crossregional_delivery.json','express_delivery.json'];
const SERVICE_FILES=['placement.json','payment_accepting.json','payment_transfer.json','boost.json','order_processing.json','storage_of_returns.json'];
const finite=v=>v!==null&&v!==''&&v!==undefined&&Number.isFinite(Number(v));
const read=async(pool,key)=>(await pool.query('select value from droprise_settings where key=$1',[key])).rows[0]?.value;
const save=async(pool,key,value)=>pool.query('insert into droprise_settings(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()',[key,JSON.stringify(value)]);
const SOURCE='Финансовый отчёт ЯМ: полная стоимость доставки до зачёта баллов Маркета';

// В JSON-финансовом отчёте netting положительный для списанных баллов,
// при корректировке знак сохраняется. Его нельзя заменять abs() или процентом.
export function aggregateYandexLogistics(sheets,from,to,{reportId,checkedAt=new Date().toISOString()}={}){
 if(!FILES.every(name=>Array.isArray(sheets[name])))throw Error('YM_LOGISTICS_SHEETS');
 const days={},quantities=new Map();
 for(let d=from;d<=to;d=shift(d,1))days[d]={day:d,complete:true,version:1,dateBasis:'service-date',source:SOURCE,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,reportId,checkedAt,items:{},issues:[]};
 for(const name of FILES)for(const r of sheets[name]){
  const raw=String(r.shopSku||'').trim(),code=raw.split('_')[0],day=String(r.serviceDateTime||'').slice(0,10);
  // Отчёт запрошен только по разрешённым campaignIds. partnerId в отчёте —
  // ID магазина (не campaignId), поэтому не сравниваем эти разные идентификаторы.
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!finite(r.servicePrice)||!finite(r.count)||!Number.isSafeInteger(Number(r.count))||!r.orderId)throw Error('YM_LOGISTICS_ROW');
  if(!code||!days[day]){if(days[day])days[day].issues.push({reason:'Нет SKU в строке логистики',file:name,orderId:r.orderId});continue;}
  if(name==='crossregional_delivery.json'&&r.netting!=null&&!finite(r.netting))throw Error('YM_LOGISTICS_POINTS');
  const cash=Math.round(Number(r.servicePrice)*100),points=name==='crossregional_delivery.json'?Math.round(Number(r.netting||0)*100):0;
  const item=days[day].items[code]||=( {logisticsCents:0,cashCents:0,pointsCents:0,logisticsUnits:0,fullLogistics:true,services:{},rows:[]} );
  item.logisticsCents+=cash+points;item.cashCents+=cash;item.pointsCents+=points;
  const svc=item.services[name]||=( {grossCents:0,cashCents:0,pointsCents:0} );svc.grossCents+=cash+points;svc.cashCents+=cash;svc.pointsCents+=points;
  item.rows.push({orderId:String(r.orderId),shopSku:raw,count:Number(r.count),file:name,serviceDateTime:r.serviceDateTime,cashCents:cash,pointsCents:points,grossCents:cash+points});
  const key=day+'|'+code+'|'+r.orderId+'|'+raw;
  quantities.set(key,Math.max(quantities.get(key)||0,Math.abs(Number(r.count))));
 }
 for(const[day,row]of Object.entries(days))for(const[code,item]of Object.entries(row.items)){
  const unique=new Map();for(const r of item.rows){const key=day+'|'+code+'|'+r.orderId+'|'+r.shopSku;unique.set(key,quantities.get(key)||0);}
  item.logisticsUnits=[...unique.values()].reduce((a,b)=>a+b,0);
  item.logistics=item.logisticsUnits>0?item.logisticsCents/100/item.logisticsUnits:null;
 }
 return days;
}

// Только JSON-листы отчёта. Ограничиваем размер архива и распаковки;
// имена файлов не используются как пути файловой системы.
export function parseYandexLogisticsZip(zip){
 const sheets=parseYandexReportZip(zip,[...FILES,...SERVICE_FILES]);
 if(!FILES.some(name=>sheets[name]))throw Error('YM_LOGISTICS_SHEETS');
 return {...Object.fromEntries(FILES.map(name=>[name,[]])),...sheets};
}
export function parseYandexReportZip(zip,allowed,defaults=[]){
 if(zip.length>32*1024*1024||zip.length<22)throw Error('YM_REPORT_ZIP_SIZE');
 let eocd=zip.length-22;while(eocd>=Math.max(0,zip.length-65557)&&zip.readUInt32LE(eocd)!==0x06054b50)eocd--;
 if(eocd<0)throw Error('YM_REPORT_ZIP');
 let pos=zip.readUInt32LE(eocd+16),unpacked=0;const count=zip.readUInt16LE(eocd+10),sheets=Object.fromEntries(defaults.map(name=>[name,[]])),seen=new Set();if(count>1000)throw Error('YM_REPORT_ZIP');
 for(let i=0;i<count;i++){
  if(pos+46>zip.length||zip.readUInt32LE(pos)!==0x02014b50)throw Error('YM_REPORT_ZIP');
  const method=zip.readUInt16LE(pos+10),size=zip.readUInt32LE(pos+20),fullSize=zip.readUInt32LE(pos+24),nl=zip.readUInt16LE(pos+28),xl=zip.readUInt16LE(pos+30),cl=zip.readUInt16LE(pos+32),offset=zip.readUInt32LE(pos+42);
  const name=zip.subarray(pos+46,pos+46+nl).toString();pos+=46+nl+xl+cl;
  if(!allowed.includes(name))continue;
  if(seen.has(name)||fullSize>64*1024*1024||offset+30>zip.length||zip.readUInt32LE(offset)!==0x04034b50)throw Error('YM_REPORT_ZIP');seen.add(name);
  const start=offset+30+zip.readUInt16LE(offset+26)+zip.readUInt16LE(offset+28);if(start+size>zip.length)throw Error('YM_REPORT_ZIP');
  const bytes=zip.subarray(start,start+size),body=method===8?inflateRawSync(bytes,{maxOutputLength:64*1024*1024}):method===0?bytes:null;
  if(!body||body.length!==fullSize||(unpacked+=body.length)>96*1024*1024)throw Error('YM_REPORT_ZIP');
  const json=JSON.parse(body.toString('utf8'));if(!Array.isArray(json.rows))throw Error('YM_REPORT_JSON');sheets[name]=json.rows;
 }
 return sheets;
}

// Листы одного отчёта, запрошенного по трём campaignIds. В сводке, как и для
// доставки, показываем стоимость до зачёта баллов. Скидки не списываем дважды.
export function aggregateYandexServices(sheets,from,to,businessId,positions={}){
 const owners=new Set(),days={};
 if(!SERVICE_FILES.some(name=>sheets[name]?.length))return days;
 for(let day=from;day<=to;day=shift(day,1))days[day]={
  day,version:1,complete:true,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,
  items:Object.create(null),account:{},unassigned:false,
 };
 for(const name of SERVICE_FILES)for(const row of sheets[name]??[]){
  const date=String(row.serviceDateTime||row.serviceDate||'').slice(0,10).replace(/^(\d\d)\.(\d\d)\.(\d{4})$/,'$3-$2-$1');
  const price=name==='placement.json'?row.totalAmount:row.servicePrice;
  const points=['placement.json','boost.json'].includes(name)?row.netting??0:0;
  if(!businessId||Number(row.businessId)!==Number(businessId)||!row.inn||
     !/^\d{4}-\d{2}-\d{2}$/.test(date)||!finite(price)||!finite(points))return {};
  owners.add(String(row.inn));
  if(owners.size!==1)return {};
  const day=days[date];
  if(!day)continue;
  const code=String(row.shopSku||'').trim().split('_')[0];
  const lines=code?(day.items[code]??={}):day.account;
  if(!code&&!['order_processing.json','storage_of_returns.json'].includes(name))day.unassigned=true;
  const cents=Math.round(Number(price)*100)+Math.round(Number(points)*100);
  (positions[date]??=[]).push([[name,row.orderId??'',row.shopSku??''].join('/'),name,-cents,row]);
  lines[name]=(lines[name]??0)+cents;
  if(!Number.isSafeInteger(lines[name]))return {};
 }
 return days;
}

export function overlayYandexLogistics(orderDays,financeDays){
 return Object.fromEntries(Object.entries(orderDays).map(([day,row])=>{
  const full=financeDays[day],items=Object.fromEntries(Object.entries(row.items||{}).map(([code,item])=>[code,{...item,logistics:null,logisticsCents:0,logisticsUnits:0}]));
  if(full?.version===1&&full.complete&&full.clientId===YM_CLIENT)for(const[code,item]of Object.entries(full.items||{}))items[code]={...items[code],...item};
  return[day,{...row,items,logisticsSource:full?.source||SOURCE,logisticsCheckedAt:full?.checkedAt,logisticsDateBasis:'service-date',logisticsComplete:!!full?.complete}];
 }));
}

export async function refreshYandexLogistics(pool,{fetcher=fetch,now=new Date()}={}){
 const ms=now.getTime(),today=historyDay(now),cfg=await read(pool,'ymCfg');if(!cfg?.apiKey)return;
 const key='ymLogisticsSync',sync=await read(pool,key)||{};
 // При первом подключении листов услуг не ждём очередного шестичасового
 // обновления старой логистики. Запрос в работе и паузы после ошибок сохраняем.
 const firstServices=sync.servicesChecked==null&&!sync.pending&&!sync.error&&ms-Date.parse(sync.checkedAt)>125000;
 if(sync.nextAt&&ms<sync.nextAt&&!firstServices)return;
 const call=async(path,body)=>{const r=await fetcher(BASE+path,{method:body?'POST':'GET',headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('YM_HTTP_'+r.status);const data=await r.json();if(data.status==='ERROR'||data.errors?.length)throw Error('YM_API_ERROR');return data;};
 try{
  if(!sync.pending){
   const planned=[];
   for(const source of ['logistics','services']){
    const stream=await registerSource(pool,'droprise','ym',YM_CLIENT,source);
    planned.push(...await financePlan(pool,stream,now,{current:true,ym:true}));
   }
   const range=batch(planned,28);
   if(!range)return save(pool,key,{...sync,nextAt:ms+5*60000});
   const {from,to}=range;
   verifyYmCampaigns(await call('/v2/campaigns'),cfg);
   const response=await call('/v2/reports/united-marketplace-services/generate?format=JSON&language=RU',{businessId:cfg.businessId,campaignIds:YM_CAMPAIGNS,dateFrom:from,dateTo:to});
   if(!response.result?.reportId)throw Error('YM_REPORT_ID');
   await save(pool,key,{...sync,error:null,pending:{id:response.result.reportId,from,to,started:ms,clientId:YM_CLIENT,campaignIds:YM_CAMPAIGNS,businessId:Number(cfg.businessId)},nextAt:ms+60000});return;
  }
  verifyYmCampaigns(await call('/v2/campaigns'),cfg);
  const job=sync.pending;if(job.clientId!==YM_CLIENT||job.businessId!==Number(cfg.businessId)||JSON.stringify(job.campaignIds)!==JSON.stringify(YM_CAMPAIGNS))throw Error('YM_REPORT_SCOPE');
  const data=await call('/v2/reports/info/'+encodeURIComponent(job.id)),state=data.result?.status;
  if(['PENDING','PROCESSING'].includes(state)&&ms-(job.started??ms)<3600000){await save(pool,key,{...sync,nextAt:ms+60000});return;}
  if(state!=='DONE'||!data.result.file){await save(pool,key,{...sync,pending:null,error:'YM_REPORT_FAILED',nextAt:ms+3600000});return;}
  const url=new URL(data.result.file);if(url.protocol!=='https:')throw Error('YM_REPORT_URL');
  const response=await fetcher(url.href,{signal:AbortSignal.timeout(45000)});if(!response.ok)throw Error('YM_DOWNLOAD_'+response.status);
  const sheets=parseYandexLogisticsZip(Buffer.from(await response.arrayBuffer()));
  const days=aggregateYandexLogistics(sheets,job.from,job.to,{reportId:job.id,checkedAt:now.toISOString()});
  const positions={};
  const services=aggregateYandexServices(sheets,job.from,job.to,cfg.businessId,positions);
  const logisticsStream=await registerSource(pool,'droprise','ym',YM_CLIENT,'logistics');
  const servicesStream=await registerSource(pool,'droprise','ym',YM_CLIENT,'services');
  const client=await pool.connect();try{await client.query('BEGIN');await client.query("select set_config('app.actor','yandex-full-logistics',true)");
   const current=await read(client,'ymCfg');
   if(Number(current?.businessId)!==job.businessId)throw Error('YM_REPORT_SCOPE');
   const checked=new Date(job.started??ms);
   for(const [day,value] of Object.entries(days)){
    const name='ymLogisticsDay:'+day;
    const previous=await read(client,name);
    const entries=Object.values(value.items).flatMap(item=>item.rows.map(row=>[
     [row.file,row.orderId,row.shopSku].join('/'),row.file,-row.grossCents,row]));
    if(value.issues.length)await flagDay(client,logisticsStream,day,now,'YM_LOGISTICS_SKU');
    else if(await reconcileDay(client,logisticsStream,day,checked,snapshot(entries,{repeated:true}),
      {previous,nonempty:!!Object.keys(previous?.items??{}).length})){
     await save(client,name,value);
    }
    const svc=services[day];
    if(!svc){await flagDay(client,servicesStream,day,now,'YM_SERVICES_MISSING');continue;}
    const old=await read(client,'ymServicesDay:'+day);
    const nonempty=!!(Object.keys(old?.items??{}).length||Object.keys(old?.account??{}).length);
    if(await reconcileDay(client,servicesStream,day,checked,snapshot(positions[day]??[],{repeated:true}),{previous:old,nonempty}))
     await save(client,'ymServicesDay:'+day,{...svc,reportId:job.id,checkedAt:now.toISOString()});
   }
   await save(client,key,{error:null,pending:null,from:job.from,to:job.to,reportId:job.id,servicesChecked:!!Object.keys(services).length,checkedAt:now.toISOString(),nextAt:Math.max(ms+60000,(job.started??ms)+125000)});await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }catch(e){await save(pool,key,{...sync,...(sync.pending&&ms-sync.pending.started>3600000?{pending:null}:{}),error:/^YM_[A-Z_0-9]+$/.test(e.message)?e.message:'YM_LOGISTICS_FAILED',nextAt:ms+15*60000});}
}
