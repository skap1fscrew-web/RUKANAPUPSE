import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {buildOzonFinancePilot,OZON_MOSKVIN,summarizeOzonFinance} from '../ozon-finance-summary.mjs';
import {moneyCents} from '../logistics-history.mjs';

if (process.argv.length!==4) throw new Error('Вызов: node server/scripts/prepare-ozon-finance.mjs <папка выгрузок> <снимок.json>');
const [, , directory, output]=process.argv;
const source=async name=>JSON.parse(await readFile(join(directory,name+'.json'),'utf8'));
const optional=async(name,fallback)=>source(name).catch(error=>{if(error.code==='ENOENT')return fallback;throw error;});
const ndjson=async name=>(await readFile(join(directory,name+'.ndjson'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
const amount=value=>moneyCents({amount:String(value).replace(/\s/g,'').replace(',','.'),currency:'RUB'});
const normalizeDay=value=>value.includes('.')?value.split('.').reverse().join('-'):value.slice(0,10);
const days=Array.from({length:31},(_,i)=>`2026-10-${String(i+1).padStart(2,'0')}`);
const [accrualDays,typeDocument,catalog,fbo,fbs,clickDocuments,performance,compensation,buyouts,costs]=await Promise.all([
  Promise.all(days.map(async day=>({day,accruals:(await source(day)).accruals}))),
  source('types'),
  source('pilot-catalog'),
  source('pilot-orders-fbo'),
  source('pilot-orders-fbs'),
  ndjson('performance-sku'),
  ndjson('performance-daily'),
  source('pilot-compensation'),
  optional('pilot-buyouts',null),
  optional('pilot-confirmed-costs',[]),
]);

const expected=new Map();
const dailyReport=performance.find(report=>report.campaigns && report.daily);
const skuCampaigns=new Set(dailyReport.campaigns.filter(campaign=>campaign.type==='SKU').map(campaign=>String(campaign.id)));
const accumulate=(table,id,day,cents)=>{
  const key=String(id)+':'+day;
  table.set(key,(table.get(key)||0)+cents);
};
for (const row of dailyReport.daily) if (skuCampaigns.has(String(row.id))) {
  accumulate(expected,row.id,normalizeDay(row.date),amount(row.moneySpent));
}
const seenCampaigns=new Set();
const clicks=[];
for (const document of clickDocuments) {
  if (seenCampaigns.has(String(document.id))) throw new Error('Повтор рекламной кампании');
  seenCampaigns.add(String(document.id));
  for (const row of document.rows) {
    const cents=amount(row.moneySpent);
    if (!cents) continue;
    const day=normalizeDay(row.date);
    clicks.push({day,sku:row.sku,cents});
  }
}
const requiredCampaigns=new Set([...expected].filter(([,cents])=>cents!==0).map(([key])=>key.split(':')[0]));
if (requiredCampaigns.size!==seenCampaigns.size || [...requiredCampaigns].some(id=>!seenCampaigns.has(id))) {
  throw new Error('Охват кампаний Performance неполный');
}
const campaignClicks=Object.fromEntries(days.map(day=>[day,0]));
for (const [key,cents] of expected) {
  const day=key.split(':')[1];
  if (!Object.hasOwn(campaignClicks,day)) throw new Error('Дневной отчёт Performance за другой период');
  campaignClicks[day]+=cents;
}
const pilot=buildOzonFinancePilot({accrualDays,types:typeDocument.accrual_types,catalog,orders:[...fbo,...fbs],clicks,compensation,buyouts,costs,campaignClicks});
for (const day of days) summarizeOzonFinance(pilot,day,day);
const {totals,products,pending}=summarizeOzonFinance(pilot,OZON_MOSKVIN.from,OZON_MOSKVIN.to);
const temporary=output+'.partial';
await writeFile(temporary,JSON.stringify(pilot),{mode:0o600,flag:'wx'});
await rename(temporary,output);
console.log(JSON.stringify({totals,products:products.length,unmapped:products.filter(row=>row.unmapped).length,pending:pending.length}));
