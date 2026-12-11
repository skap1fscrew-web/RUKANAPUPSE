import test from 'node:test';import assert from 'node:assert/strict';
import {redemptionForecast,shiftDay,startRedemptionHistory} from '../redemption-history.mjs';
import {historyDay,historyCutoff} from '../history-policy.mjs';
const finance=()=>Array.from({length:8},(_,i)=>({accrual_day:shiftDay('2026-11-23',i),payload:{accruals:i===0?[{unit_number:'a',posting:{products:[{sku:1,quantity:8,commission:{sale_amount:{amount:'1000'}}}]}}]:i===7?[{unit_number:'today',posting:{products:[{sku:1,quantity:100,commission:{sale_amount:{amount:'1000'}}}]}}]:[]}}));
const returns={from:'2026-11-01',to:'2026-11-30',returns:[{id:1,type:'Cancellation',product:{offer_id:'01',quantity:2},logistic:{return_date:'2026-11-25T12:00:00Z'}}]};
test('Прогноз использует 7 предыдущих дней, текущий день исключён',()=>{
 const d=redemptionForecast(finance(),returns,{'1':'01'},'2026-11-30','2026-11-30',7)['2026-11-30'];
 assert.equal(d.from,'2026-11-23');assert.equal(d.to,'2026-11-29');assert.deepEqual(d.items['01'],{sales:8,returns:2,percent:80});
});
test('Неполное окно не превращается в 100% выкупа',()=>{
 assert.deepEqual(redemptionForecast(finance().slice(1),returns,{'1':'01'},'2026-11-30','2026-11-30',7),{});
});
test('Нет решений — нет коэффициента',()=>{
 const rows=finance().map(x=>({...x,payload:{accruals:[]}}));
 assert.deepEqual(redemptionForecast(rows,{...returns,returns:[]},{'1':'01'},'2026-11-30','2026-11-30',7)['2026-11-30'].items,{});
});
test('Повтор возврата отклоняется',()=>{
 assert.throws(()=>redemptionForecast(finance(),{...returns,returns:[...returns.returns,...returns.returns]},{'1':'01'},'2026-11-30','2026-11-30',7),/DUPLICATE/);
});
test('Будущие даты не заполняются даже при полном историческом окне',()=>{
 const days=redemptionForecast(finance(),returns,{'1':'01'},'2026-11-30','2026-12-01',7,'2026-11-30');
 assert.ok(days['2026-11-30']);assert.equal(days['2026-12-01'],undefined);
});

test('Сбор Мелори заполняет историю для окна 28 дней, даже когда сбор Дропрайса завершился ошибкой',{timeout:5000},async()=>{
 const today=historyDay();
 const firstDay=shiftDay(today,-41);
 const savedDay=shiftDay(firstDay,1);
 const errors=[],saved=[],checked=[],fetched=[];
 const completion=Promise.withResolvers();
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('create table'))return {rows:[]};
  if(sql.includes("updated_at>now()")){checked.push(params[0]);return {rowCount:0};}
  if(sql.includes('from droprise_settings'))return {rows:[]};
  if(sql.includes('from settings'))return {rows:[{value:{clientId:'melori-seller',apiKey:'fixture'}}]};
  if(sql.includes('from app_private.ozon_logistics_days')){
   assert.deepEqual(params,['melori',firstDay,today,historyCutoff(today),'melori-seller']);
   return {rows:[{day:savedDay}]};
  }
  if(sql.startsWith('select 1 from app_private.ozon_redemption_finance_days'))return {rowCount:0};
  if(sql.startsWith('select payload from app_private.ozon_returns_history'))return {rows:[]};
  if(sql.startsWith('insert into app_private.ozon_redemption_finance_days'))return {rows:[]};
  if(sql.startsWith('insert into app_private.ozon_returns_history')){
   saved.push({project:params[0],...JSON.parse(params[1])});
   return {rows:[]};
  }
  throw new Error('Неожиданный запрос');
 }};
 const stop=await startRedemptionHistory(pool,{
  logger:{
   error:(event,details)=>errors.push([event,details]),
   info:(event,details)=>completion.resolve({event,...details}),
  },
  fetcher:async(url,request)=>{
   assert.equal(request.headers['Client-Id'],'melori-seller');
   const body=JSON.parse(request.body);
   if(url.endsWith('/v1/finance/accrual/by-day')){
    fetched.push(body.date);
    return Response.json({accruals:[]});
   }
   assert.ok(url.endsWith('/v1/returns/list'));
   assert.equal(body.filter.logistic_return_date.time_from,shiftDay(firstDay,-1)+'T21:00:00Z');
   return Response.json({returns:[],has_next:false});
  },
 });
 try {
  assert.deepEqual(await completion.promise,{event:'returns_history_saved',project:'melori',count:0,types:[]});
  assert.deepEqual(checked.sort(),['droprise','melori']);
  assert.deepEqual(errors,[['returns_history_failed',{project:'droprise'}]]);
  assert.deepEqual(saved,[{project:'melori',from:firstDay,to:today,returns:[]}]);
  assert.equal(fetched[0],firstDay);
  assert.equal(fetched.at(-1),today);
  assert.equal(fetched.includes(savedDay),false);
 } finally {stop();}
});
