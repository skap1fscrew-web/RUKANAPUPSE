import {mergeMetricSetting} from './history-policy.mjs';
export const TABLES = Object.freeze({
 products: { key: 'id', json: 'data' }, jobs: { key: 'id', json: 'data' }, settings: { key: 'key', json: 'value' },
 droprise_products: { key: 'id', json: 'data' }, droprise_jobs: { key: 'id', json: 'data' }, droprise_settings: { key: 'key', json: 'value' },
});
export class ApiError extends Error { constructor(status,message) { super(message);this.status=status; } }
export function tableMeta(name, service=false) {
 const meta=(Object.hasOwn(TABLES,name)?TABLES[name]:null) || (service && name==='allowed_emails' ? {key:'email',json:null}:null);
 if(!meta) throw new ApiError(400,'Недоступная таблица');
 return meta;
}
function columns(meta) { return [meta.key,meta.json,...(meta.json?['updated_at']:[])].filter(Boolean); }
function selectColumns(select, meta) {
 const cols=columns(meta), list=(select || cols.join(',')).split(',');
 if(list.includes('*')) { if(list.length!==1) throw new ApiError(400,'Некорректные столбцы');return cols.join(','); }
 return list.map(c=>{if(!cols.includes(c))throw new ApiError(400,'Недоступный столбец');return c;}).join(',');
}
export function compileQuery(input, service=false) {
 if(!input || typeof input!=='object')throw new ApiError(400,'Некорректный запрос');
 const {table,operation='select',filters=[],row,select}=input;
 const meta=tableMeta(table,service), cols=columns(meta), values=[];
 const bind=v=>{values.push(v);return '$'+values.length};
 if(!Array.isArray(filters)||filters.length>10)throw new ApiError(400,'Некорректные условия');
 const where=filters.map(f=>{
  if(!f || !cols.includes(f.column) || !['eq','neq','like'].includes(f.operator) || (f.operator==='like'&&f.column!==meta.key))throw new ApiError(400,'Недопустимое условие');
  return `${f.column} ${f.operator==='eq'?'=':f.operator==='neq'?'<>':'LIKE'} ${bind(f.value)}`;
 });
 const suffix=where.length?' WHERE '+where.join(' AND '):'';
 const projection=selectColumns(select,meta);
 if(operation==='select') {
  const limit=input.limit===undefined?1000:Number(input.limit), offset=Number(input.offset||0);
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000||!Number.isSafeInteger(offset)||offset<0)throw new ApiError(400,'Недопустимый диапазон');
  return {text:`SELECT ${projection} FROM public.${table}${suffix} ORDER BY ${meta.key} LIMIT ${bind(limit)} OFFSET ${bind(offset)}`,values};
 }
 if(!['insert','upsert','update','delete'].includes(operation))throw new ApiError(400,'Недоступная операция');
 if (table === 'settings' || table === 'droprise_settings') {
  const key = row?.key ?? filters.find(filter => filter.column === 'key' && filter.operator === 'eq')?.value;
  if (key === 'purchaseBatches' && operation !== 'insert') {
   const expectedValue = filters.find(filter => filter.column === 'value' && filter.operator === 'eq');
   if (operation !== 'update' || typeof expectedValue?.value !== 'string' || !Array.isArray(row?.value)) {
    throw new ApiError(409, 'Обновите AllPlugs для сохранения закупок');
   }
  }
 }
 if(operation==='delete') {
  if(!filters.some(f=>f.column===meta.key&&f.operator==='eq'))throw new ApiError(400,'Укажите запись для удаления');
  return {text:`DELETE FROM public.${table}${suffix} RETURNING ${projection}`,values};
 }
 if(!row || typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!cols.includes(k)))throw new ApiError(400,'Некорректная запись');
 if(operation==='update') {
  if(!filters.some(f=>f.column===meta.key&&f.operator==='eq'))throw new ApiError(400,'Укажите запись для изменения');
  if(Object.hasOwn(row,meta.key)) {
   const id=filters.find(f=>f.column===meta.key&&f.operator==='eq').value;
   if(String(row[meta.key])!==String(id))throw new ApiError(400,'Нельзя изменять идентификатор');
  }
  const patch=Object.keys(row).filter(k=>k!==meta.key&&k!=='updated_at');
  if(!patch.length)throw new ApiError(400,'Пустое изменение');
  const sets=patch.map(k=>`${k}=${bind(k===meta.json?JSON.stringify(row[k]):row[k])}`);
  sets.push('updated_at=clock_timestamp()');
  return {text:`UPDATE public.${table} SET ${sets.join(',')}${suffix} RETURNING ${projection}`,values};
 }
 if(typeof row[meta.key]!=='string'||!row[meta.key]||row[meta.key].length>512||(!Object.hasOwn(row,meta.json)&&meta.json))throw new ApiError(400,'Нет идентификатора или данных');
 if(meta.json && row[meta.json]===null)throw new ApiError(400,'Нет данных');
 const keys=[meta.key,meta.json].filter(Boolean), params=keys.map(k=>bind(k===meta.json?JSON.stringify(row[k]):row[k]));
 if(filters.length)throw new ApiError(400,'Для вставки не нужны фильтры');
 const conflict=operation==='upsert'&&meta.json?` ON CONFLICT (${meta.key}) DO UPDATE SET ${meta.json}=excluded.${meta.json},updated_at=clock_timestamp()`:'';
 return {text:`INSERT INTO public.${table} (${keys.join(',')}) VALUES (${params.join(',')})${conflict} RETURNING ${projection}`,values};
}
async function guardPurchases(client, input) {
 const reject = message => { throw new ApiError(409, message); };
 const intent = input.purchaseEdit;
 if (intent?.version !== 1 || !Array.isArray(intent.remove))
  reject('Версия закупок устарела. Сохраните копию партии и обновите страницу.');
 const {rows} = await client.query('SELECT value FROM public.' + input.table + ' WHERE key=$1 FOR UPDATE', ['purchaseBatches']);
 if (input.operation === 'update') {
  const expected = input.filters.find(f => f.column === 'value' && f.operator === 'eq').value;
  if (!rows.length || !(await client.query('select $1::jsonb = $2::jsonb as same', [JSON.stringify(rows[0].value), expected])).rows[0].same) return false;
 }
 const previous = rows[0]?.value ?? [];
 function index(list) {
  if (!Array.isArray(list)) reject('Повреждён список закупок');
  const map = new Map();
  for (const row of list) {
   if (typeof row?.id !== 'string' || !row.id || map.has(row.id)) reject('Повтор или отсутствие идентификатора в закупках');
   map.set(row.id, row);
  }
  return map;
 }
 const next = index(input.row.value);
 const before = index(previous);
 const permitted = new Set(intent.remove.map(entry => JSON.stringify(entry)));
 const added = new Set();
 for (const [id, batch] of before) {
  if (!next.has(id) && !permitted.has(JSON.stringify([id]))) reject('Отмена записи: партия исчезла без команды удаления');
 }
 for (const [id, batch] of next) {
  const old = index(before.get(id)?.items ?? []);
  const items = index(batch.items);
  for (const [key, row] of old) {
   if (!items.has(key) && !permitted.has(JSON.stringify([id,key,row.productId])))
    reject('Отмена записи: товар исчез без команды удаления. Правки остались во вкладке.');
  }
  for (const [key, row] of items) {
   if (old.has(key)) {
    if (row.productId !== old.get(key).productId) reject('Нельзя заменить товар в существующей строке');
   } else {
    if (typeof row.productId !== 'string' || !row.productId) reject('Нет ссылки на товар');
    added.add(row.productId);
   }
  }
 }
 if (added.size) {
  const table = input.table === 'settings' ? 'products' : 'droprise_products';
  const found = await client.query("SELECT id FROM public."+table+" WHERE id::text = ANY($1::text[]) AND coalesce(data->>'deletedAt','')='' FOR SHARE", [[...added]]);
  if (found.rows.length !== added.size) throw new ApiError(422,'Карточка товара ещё не сохранена. Проверьте карточку и повторите сохранение партии.');
 }
}

export async function runQuery(pool,input,actor,service=false) {
 const q=compileQuery(input,service);
 if(input.operation==='select'||!input.operation)return (await pool.query(q.text,q.values)).rows;
 const client=await pool.connect();
 try {
  await client.query('BEGIN');await client.query("select set_config('app.actor',$1,true)",[actor]);
  let actual=q;
  const key=input.row?.key||input.filters?.find(f=>f.column==='key'&&f.operator==='eq')?.value;
  if (['settings','droprise_settings'].includes(input.table) && key === 'purchaseBatches') {
   if (await guardPurchases(client, input) === false) {
    await client.query('ROLLBACK');
    return [];
   }
  }
  if(['settings','droprise_settings'].includes(input.table)&&input.row?.value&&['ozAd','ozSum','wbOrders','wbSales','wbOrdSum','wbAdSpend'].includes(key)){
   const old=(await client.query(`select value from public.${input.table} where key=$1 for update`,[key])).rows[0]?.value;
   actual=compileQuery({...input,row:{...input.row,value:mergeMetricSetting(key,old,input.row.value)}},service);
  }
  const result=await client.query(actual.text,actual.values);await client.query('COMMIT');return result.rows;
 }
 catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export async function changes(pool,after,limit=200) {
 if(!/^\d+$/.test(String(after)))throw new ApiError(400,'Некорректный курсор');
 const {rows}=await pool.query('select seq::text,table_name,row_key,event_type from app_private.events where seq>$1 order by seq limit $2',[after,limit]);
 const result=[];
 const latest=new Map();for(const e of rows)latest.set(e.table_name+":"+e.row_key,e);
 for(const e of latest.values()){
  if(e.table_name==='product_abc_review'){
   result.push({seq:e.seq,table:e.table_name,eventType:'UPDATE',new:{project:e.row_key},old:{}});
   continue;
  }
  const meta=TABLES[e.table_name];if(!meta)continue;
  const row=(await pool.query(`select * from public.${e.table_name} where ${meta.key}=$1`,[e.row_key])).rows[0];
  result.push({seq:e.seq,table:e.table_name,eventType:row?(e.event_type==='INSERT'?'INSERT':'UPDATE'):'DELETE',new:row||{},old:{[meta.key]:e.row_key}});
 }
 return {events:result,cursor:rows.at(-1)?.seq||String(after)};
}
