import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeLogistics,moneyCents,syncLogistics} from '../logistics-history.mjs';
const money=amount=>({amount:String(amount),currency:'RUB'});
const service=(type_id,amount)=>({type_id,accrued:money(amount)});
const posting=(id,unit,services,sale='1000')=>({accrual_id:id,unit_number:unit,posting:{delivery_schema:'Fbs',products:[{sku:1,quantity:1,commission:sale==null?null:{sale_amount:money(sale)},delivery:{services}}]}});
test('Проверенный ноябрьский расчёт не меняется без возвратов',()=>{
 const rows=[posting(1,'a',[service(32,'-69'),service(29,'-6.21')]),posting(2,'b',[service(32,'-86'),service(17,'-10'),service(29,'-11.17'),service(46,'-50')])];
 const b=summarizeLogistics(rows,{'1':'05522'}).items['05522'];
 assert.equal(b.expenseCents,18238);assert.equal(b.units,2);assert.equal(b.average,91.19);
});
test('05532: логистика невыкупа входит в расходы, а возврат обнуляет чистые продажи',()=>{
 const rows=[posting(1,'a',[service(32,'-104'),service(17,'-10'),service(29,'-8.35')]),posting(2,'b',[service(32,'-72'),service(29,'-7.10')],null),posting(3,'returned',[],'-7500'),{accrual_id:4,unit_number:'packed',item_fees:{fees:[{sku:1,quantity:1,fees:[service(38,'-10'),service(39,'-20')]}]}}];
 const b=summarizeLogistics(rows,{'1':'05532'}).items['05532'];
 assert.equal(b.expenseCents,20145);assert.equal(b.units,2);assert.equal(b.soldUnits,1);assert.equal(b.returnedUnits,1);assert.equal(b.average,null);
});
test('Корректировка расхода не создаёт продажи',()=>{
 const b=summarizeLogistics([posting(1,'a',[service(32,'-100')]),posting(2,'a',[service(32,'20')],null)],{'1':'01'}).items['01'];
 assert.equal(b.expenseCents,8000);assert.equal(b.units,1);assert.equal(b.average,80);
});
test('Обратная перевозка учитывается и без продаж',()=>{
 const b=summarizeLogistics([posting(1,'a',[service(59,'-100')],null)],{'1':'01'}).items['01'];assert.equal(b.average,null);assert.equal(b.expenseCents,10000);assert.equal(b.units,1);
});
test('Повтор начисления отклоняется',()=>{const row=posting(1,'a',[service(32,'-100')]);assert.throws(()=>summarizeLogistics([row,row],{'1':'01'}),/DUPLICATE/);});
test('Денежные суммы складываются в копейках',()=>{assert.equal(moneyCents(money('-0.29')),-29);assert.throws(()=>moneyCents(money('1.001')),/AMOUNT/);});

test('Проверенный пример 05522 за 20 и 21 сентября',()=>{
 for(const [amounts,average] of [[[116.65,113.86,97.63],109.38],[[96.74,212,102.38],137.04]]){
  const rows=amounts.map((n,i)=>posting(i+1,String(i),[service(32,String(-n))]));
  const b=summarizeLogistics(rows,{'1':'05522'}).items['05522'];assert.equal(b.units,3);assert.equal(b.average,average);
 }
});

test('Логистика Мелори загружается из своего кабинета и сохраняется отдельно от Дропрайса',async()=>{
 let saved;
 const pool={query:async(sql,params)=>{
  if(sql.includes("where key='ozCfg'")){assert.ok(sql.includes('from settings '));return {rows:[{value:{clientId:'chatova',apiKey:'test-secret'}}]};}
  if(sql.includes('stock_snapshots')){assert.equal(params[0],'melori');return {rows:[{payload:{products:[{offer_id:'06205_M',sku:1}]}}]};}
  if(sql.startsWith('select 1'))return {rowCount:0,rows:[]};
  if(sql.startsWith('insert')){saved={project:params[0],day:params[1],payload:JSON.parse(params[2])};return {rows:[]};}
  throw Error('Unexpected query');
 }};
 await syncLogistics(pool,'melori',['2026-11-30'],{logger:{info(){}},fetcher:async(url,options)=>{assert.equal(options.headers['Client-Id'],'chatova');assert.equal(JSON.parse(options.body).date,'2026-11-30');return Response.json({accruals:[posting(1,'melori',[service(32,'-100')])]});}});
 assert.equal(saved.project,'melori');assert.equal(saved.payload.accountId,'chatova');assert.equal(saved.payload.items['06205'].average,100);assert.ok(!JSON.stringify(saved).includes('test-secret'));
});
