import {historyDay} from './history-policy.mjs';
import {YM_CLIENT,YM_CAMPAIGNS,verifyYmCampaigns} from './yandex-scope.mjs';
import {parseYandexReportZip} from './yandex-logistics.mjs';
import {loadTaxSettings} from './tax-settings.mjs';
import {estimateIncomeTax,ozonIncomeTaxSettings} from './ozon-rnp-tax.mjs';
import {addOzonRnpProfit} from './ozon-rnp-profit.mjs';

const key='ymRealizationSync';
const prefix='ymRealization:v1:';
const read=async(pool,k)=>(await pool.query('select value from droprise_settings where key=$1',[k])).rows[0]?.value;
const save=(pool,k,value)=>pool.query('insert into droprise_settings(key,value) values($1,$2::jsonb) on conflict(key) do update set value=excluded.value,updated_at=now()',[k,JSON.stringify(value)]);
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const reportKey=(month,id)=>prefix+month+':'+id;
const endOfMonth=month=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);
const inScope=(row,month,id)=>row?.clientId===YM_CLIENT && row.campaignId===id && row.month===month;
const fields=[
  ['delivered.json','deliveryDate','deliveredCount','deliveredPriceSumWithVatAndNoDiscounts','sold'],
  ['returned.json','returnWarehouseOrScAcceptDate','returnedCount','returnPriceSumWithVatAndNoDiscounts','returned'],
];
const empty=()=>({sold:0,soldCents:0,returned:0,returnedCents:0});

export function aggregateRealization(sheets,month) {
  const days={};
  if (!fields.some(([file])=>Array.isArray(sheets[file])) && !Array.isArray(sheets['transferred_to_delivery.json']) && !Array.isArray(sheets['unredeemed.json'])) throw Error('YM_REALIZATION_FILES');
  for (const [file,date,quantity,total,kind] of fields) for (const row of sheets[file]??[]) {
    const day=String(row[date]??'').slice(0,10).replace(/^(\d\d)\.(\d\d)\.(\d{4})$/,'$3-$2-$1');
    const code=String(row.yourSku||row.shopSku||'').trim().split('_')[0];
    const units=Number(row[quantity]),cents=Math.round(Number(row[total])*100);
    if (!code || !/^\d{4}-\d\d-\d\d$/.test(day) || day.slice(0,7)!==month || day.slice(8)==='00' || day>endOfMonth(month) ||
        !Number.isSafeInteger(units) || units<=0 || !/^\d+(\.\d+)?$/.test(String(row[total])) ||
        !Number.isSafeInteger(cents)) throw Error('YM_REALIZATION_ROW');
    const items=days[day]??=Object.create(null);
    const item=items[code]??=empty();
    item[kind]+=units;
    item[kind+'Cents']+=cents;
  }
  return days;
}

// Один отчёт на магазин и календарный месяц. Не сохраняем чеки и данные покупателей.
export async function refreshRealization(pool,{fetcher=fetch,now=new Date()}={}) {
  const ms=now.getTime(),today=historyDay(now);
  const sync=await read(pool,key)??{};
  if (sync.nextAt>ms) return;
  const cfg=await read(pool,'ymCfg');
  if (!cfg?.apiKey) return;
  const call=async(path,body)=>{
    const r=await fetcher('https://api.partner.market.yandex.ru'+path,{
      method:body?'POST':'GET',headers:{'Api-Key':cfg.apiKey,'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000),
    });
    if (!r.ok) throw Error('YM_HTTP_'+r.status);
    return r.json();
  };
  let job=sync.pending;
  try {
    verifyYmCampaigns(await call('/v2/campaigns'),cfg);
    if (!job) {
      const first=shift(today,-41);
      const months=new Set();
      for (let d=shift(today,-1);d>=first;d=shift(d,-1)) months.add(d.slice(0,7));
      const requests=[...months].flatMap(month=>YM_CAMPAIGNS.map(campaignId=>({month,campaignId})));
      const {rows}=await pool.query('select key,value - \'days\' as value from droprise_settings where key=any($1::text[])',
        [requests.map(r=>reportKey(r.month,r.campaignId))]);
      const saved=new Map(rows.map(r=>[r.key,r.value]));
      const request=requests.find(({month,campaignId})=>{
        const old=saved.get(reportKey(month,campaignId));
        const required=[endOfMonth(month),shift(today,-1)].sort()[0];
        return !inScope(old,month,campaignId) || !old.complete || !old.through || old.through<required ||
          (month>=shift(today,-7).slice(0,7) && ms-old.checkedAt>=6*3600000);
      });
      if (!request) return save(pool,key,{nextAt:ms+15*60000});
      const {campaignId,month}=request;
      const response=await call('/v2/reports/goods-realization/generate?format=JSON',{
        campaignId,year:Number(month.slice(0,4)),month:Number(month.slice(5)),
      });
      const id=response.result?.reportId;
      if (!id) throw Error('YM_REALIZATION_ID');
      job={id,month,campaignId,clientId:YM_CLIENT,businessId:Number(cfg.businessId),started:ms};
      return save(pool,key,{pending:job,nextAt:ms+60000});
    }
    const {campaignId,month}=job;
    if (!YM_CAMPAIGNS.includes(campaignId) || job.clientId!==YM_CLIENT || job.businessId!==Number(cfg.businessId)) {
      job=null;
      throw Error('YM_REALIZATION_SCOPE');
    }
    const {result}=await call('/v2/reports/info/'+encodeURIComponent(job.id));
    if (['PENDING','PROCESSING'].includes(result?.status) && ms-job.started<3600000) return save(pool,key,{pending:job,nextAt:ms+60000});
    if (result?.status!=='DONE') throw Error('YM_REALIZATION_FAILED');
    const name=reportKey(month,campaignId);
    let days={};
    if (result.subStatus!=='NO_DATA') {
      if (result.subStatus || !result.file || new URL(result.file).protocol!=='https:') throw Error('YM_REALIZATION_FILE');
      const response=await fetcher(result.file,{signal:AbortSignal.timeout(45000)});
      if (!response.ok) throw Error('YM_REALIZATION_DOWNLOAD');
      const sheets=parseYandexReportZip(Buffer.from(await response.arrayBuffer()),
        [...fields.map(([file])=>file),'transferred_to_delivery.json','unredeemed.json']);
      days=aggregateRealization(sheets,month);
    }
    const last=endOfMonth(month);
    const yesterday=shift(historyDay(new Date(job.started)),-1);
    const through=last<yesterday?last:yesterday;
    if (!Object.keys(days).length) {
      if (Object.keys((await read(pool,name))?.days??{}).length) throw Error('YM_REALIZATION_EMPTY');
      const cache=await read(pool,'ymOrderCache:v1');
      if (cache?.orders?.some(o=>!o.fake && o.campaignId===campaignId &&
          o.deliveredAt?.startsWith(month) && o.deliveredAt<=through)) throw Error('YM_REALIZATION_EMPTY');
    }
    await save(pool,name,{month,campaignId,clientId:YM_CLIENT,complete:true,days,checkedAt:ms,through});
    await save(pool,key,{nextAt:Math.max(ms,job.started+125000)});
  } catch (e) {
    await save(pool,key,{nextAt:ms+15*60000,error:/^YM_[A-Z_0-9]+$/.test(e.message)?e.message:'YM_REALIZATION_ERROR'});
  }
}

export async function addYmRealization(pool,from,to,days) {
  const months=[...new Set(Object.keys(days).map(day=>day.slice(0,7)))];
  const keys=months.flatMap(month=>YM_CAMPAIGNS.map(id=>reportKey(month,id)));
  const {rows}=await pool.query('select key,value from droprise_settings where key=any($1::text[])',[keys]);
  const reports=new Map(rows.map(r=>[r.key,r.value]));
  const result={days:{}};
  for (const month of months) {
    const sources=YM_CAMPAIGNS.map(id=>reports.get(reportKey(month,id)));
    if (!sources.every((s,i)=>inScope(s,month,YM_CAMPAIGNS[i]) && s.complete && s.days && s.through)) continue;
    const rate=ozonIncomeTaxSettings((await loadTaxSettings(pool,month)).moskvin);
    for (const [day,data] of Object.entries(days)) {
      if (!day.startsWith(month) || sources.some(s=>s.through<day)) continue;
      const items=Object.create(null);
      for (const s of sources) for (const [code,entry] of Object.entries(s.days[day]??{})) {
        const item=items[code]??=empty();
        for (const field of Object.keys(item)) item[field]+=entry[field];
      }
      for (const item of Object.values(items)) {
        item.costUnits=item.sold-item.returned;
        item.amountCents=item.soldCents-item.returnedCents;
        item.lines={realization:{}};
        item.tax=rate?estimateIncomeTax(item.amountCents,0,item.amountCents,rate):null;
      }
      result.days[day]={items,taxEstimated:true};
      data.realization=items;
    }
  }
  await addOzonRnpProfit(pool,'droprise',from,to,result,{signedCosts:true});
}
