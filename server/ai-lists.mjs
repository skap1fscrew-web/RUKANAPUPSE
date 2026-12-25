import {ApiError} from './data.mjs';
import {stockHistoryView} from './stock-history-view.mjs';
import {wbProductLinks} from './wb-rnp-accruals.mjs';
import {YM_CLIENT} from './yandex-scope.mjs';
import {stageOf} from '../src/lib/jobState.js';

const page=(rows,{offset,limit})=>({
  items:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null,
});

async function ownTasks(db,prefix,email,{limit,offset}) {
  // Как в cloud.js, справочник профилей общий. Задачи выбираем строго из проекта ключа.
  const {rows}=await db.query(`
    with profiles as (
      select p->>'id' as id,lower(p->>'email') as email from public.settings s
      cross join lateral jsonb_array_elements(s.value) p where s.key='profiles'
    )
    select id,(select count(*) from profiles other where other.id=profiles.id)=1 as unique_id
    from profiles where email=$1
  `,[email]);
  if (rows.length!==1 || !rows[0].id || !rows[0].unique_id) throw new ApiError(403,'Профиль исполнителя не определён');
  const tasks=await db.query(`
    select id,left(data->>'title',250) as title,data->>'date' as date,
           data->>'stage' as stage,data->'done' as done
    from public.${prefix}jobs
    where nullif(data->>'deletedAt','') is null and
      case when jsonb_typeof(data->'assignees')='array' and data->'assignees'<>'[]'::jsonb
        then data->'assignees' ? $1 else data->>'assignee'=$1 end
    order by data->>'date',id limit $2 offset $3
  `,[rows[0].id,limit+1,offset]);
  return tasks.rows.map(row=>({id:row.id,title:row.title,date:row.date,stage:stageOf(row)}));
}

async function purchases(db,prefix,{code,limit,offset},prices) {
  const {rows}=await db.query(`
    select left(batch->>'name',120) as batch,left(batch->>'status',40) as status,
           product.data->>'code' as code, item->>'qty' as qty
           ${prices?",item->>'priceCny' as cny":""}
    from public.${prefix}settings s
    cross join lateral jsonb_array_elements(s.value) with ordinality b(batch,bi)
    cross join lateral jsonb_array_elements(batch->'items') with ordinality i(item,ii)
    left join public.${prefix}products product on product.id::text=item->>'productId'
    where s.key='purchaseBatches' and nullif(batch->>'deletedAt','') is null
      and nullif(item->>'deletedAt','') is null and nullif(product.data->>'deletedAt','') is null
      and ($1::text is null or product.data->>'code'=$1)
      and not exists(select 1 from public.${prefix}settings a
        where a.key='purchaseBatchArchive:'||(batch->>'id') and jsonb_typeof(a.value)='string' and a.value<>'""'::jsonb)
    order by bi,ii limit $2 offset $3
  `,[code??null,limit+1,offset]);
  return rows.map(({qty,cny,...row})=>({...row,...(prices?{purchasePriceCny:amount(cny)}:{}),units:/^\d+$/.test(qty)&&Number.isSafeInteger(+qty)?+qty:null}));
}

async function stocks(db,prefix,query) {
  const {project,market,day,code,limit,offset}=query;
  let quantities,capturedAt,measure,unmapped=0;
  if (market==='ym') {
    const {rows}=await db.query("select value from public.droprise_settings where key=$1",['directYmStock:'+day]);
    const snapshot=rows[0]?.value;
    if (snapshot?.day===day && (snapshot.clientId==null || snapshot.clientId===YM_CLIENT)) {
      quantities=snapshot.items;
      capturedAt=snapshot.capturedAt;
      measure='FBY, включая резерв';
    }
  } else {
    const {rows}=await db.query(`select snapshot_day::text,captured_at,payload from app_private.stock_snapshots
      where project=$1 and marketplace=$2 and snapshot_day=$3`,[project,market,day]);
    const snapshot=stockHistoryView(rows,market).days[day];
    quantities=snapshot?.items;
    capturedAt=snapshot?.capturedAt;
    measure='Доступно на Ozon';
    if (market==='wb' && quantities) {
      measure='Остаток WB по quantity';
      const products=await db.query(`select data->>'code' as code,data->>'wb' as wb from public.${prefix}products
        where nullif(data->>'deletedAt','') is null`);
      const codes=wbProductLinks(products.rows);
      const mapped=Object.create(null);
      for (const [nm,units] of Object.entries(quantities)) {
        const key=codes.get(nm);
        if (!key) { unmapped++; continue; }
        mapped[key]=(mapped[key]??0)+units;
      }
      quantities=mapped;
    }
  }
  if (!quantities) throw new ApiError(404,'За эту дату нет снимка остатков');
  const items=Object.keys(quantities).filter(key=>!code || code===key).sort()
    .slice(offset,offset+limit+1).map(key=>({code:key,units:Number.isSafeInteger(quantities[key])?quantities[key]:null}));
  return {capturedAt,measure,unmapped,...page(items,query)};
}

export async function readList(db,resource,query,email,scopes=[]) {
  const prefix=query.project==='droprise'?'droprise_':'';
  if (resource==='costs') return costs(db,prefix,query);
  if (resource==='stocks') return stocks(db,prefix,query);
  if (resource==='tasks') return page(await ownTasks(db,prefix,email,query),query);
  if (resource==='purchases') return page(await purchases(db,prefix,query,scopes.includes('costs')),query);
  const {code,limit,offset}=query;
  const {rows}=await db.query(`
    select data->>'code' as code,left(data->>'name',180) as name
    from public.${prefix}products where nullif(data->>'deletedAt','') is null
      and ($1::text is null or data->>'code'=$1)
    order by data->>'code',id limit $2 offset $3`,[code??null,limit+1,offset]);
  return page(rows,query);
}

function amount(value) {
  if(typeof value==='string' && /^\d+([.,]\d+)?$/.test(value.trim())) value=Number(value.replace(',','.'));
  return Number.isFinite(value)&&value>=0 ? Math.round(value*100)/100 : null;
}

async function costs(db,prefix,query) {
  const {code,limit,offset}=query;
  const {rows}=await db.query(`
    with snapshot as (
      select value from public.${prefix}settings
      where key like 'inventoryCost:____-__-__' and key='inventoryCost:'||(value->>'day')
        and value @> '{"version":2,"direct":true}'::jsonb
      order by key desc limit 1
    )
    select p.data->>'code' as code,p.data#>>'{purchase,priceCny}' as cny,
      s.value->>'day' as day,s.value->'items'->(p.data->>'code') as item
    from public.${prefix}products p left join snapshot s on true
    where nullif(p.data->>'deletedAt','') is null and nullif(p.data->>'code','') is not null
      and ($1::text is null or p.data->>'code'=$1)
    order by p.data->>'code',p.id limit $2 offset $3`,[code??null,limit+1,offset]);
  return {costDay:rows[0]?.day??null,preliminary:true,...page(rows.map(({code,cny,item})=>{
    const receipt=item?.layers?.[0];
    return {code,unitCostRub:item?.reason?null:amount(item?.average),purchasePriceCny:amount(cny),
      latestReceiptPriceRub:amount(receipt?.price),receiptDay:receipt?.moment?.slice(0,10)??null};
  }),query)};
}
