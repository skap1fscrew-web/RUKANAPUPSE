import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {atomic,calendar,financePlan,recalculateFinance,reconcileDay,registerSource,snapshot,shift} from '../finance-history.mjs';
import {financeCommand} from '../scripts/finance.mjs';
import {syncBuyoutProject} from '../ozon-buyout-history.mjs';
import {syncLogistics} from '../logistics-history.mjs';
import {refreshWbFinance} from '../wb-rnp.mjs';

const db=new PGlite();
const now=new Date('2026-12-10T09:00:00Z');
const day='2026-11-24';
const empty=snapshot([]);
const one=snapshot([['a','buyout',400000,{units:1}]]);
const put=(id,d,at,s)=>atomic(db,()=>reconcileDay(db,id,d,at,s));
before(async()=>{
  await db.exec('create schema app_private; create table droprise_settings(key text primary key,value jsonb,updated_at timestamptz);create table settings(like droprise_settings including all)');
  for(const name of ['003-stock-history','006-logistics-history','008-ozon-finance-pilots','010-ozon-buyout-days','014-finance','014-finance'])
    await db.exec(await readFile(new URL('../sql/'+name+'.sql',import.meta.url),'utf8'));
});
after(()=>db.close());

test('10-е по Москве, пропуск запуска, границы 14, 30, 90 дней, предварительный день',async()=>{
  const stream=await registerSource(db,'droprise','ozon','test','buyouts');
  await financePlan(db,stream,new Date('2026-12-09T20:59Z'));
  const months=async()=>(await db.query('select month::text from app_private.finance_months where stream=$1 order by month',[stream])).rows.map(r=>r.month);
  assert.deepEqual(await months(),['2026-10-01']);
  await financePlan(db,stream,new Date('2026-12-09T21:00Z'));
  assert.deepEqual(await months(),['2026-10-01','2026-11-01']);
  await financePlan(db,stream,new Date('2027-03-16T08:00Z'));
  assert.deepEqual((await months()).slice(-3),['2026-12-01','2027-01-01','2027-02-01']);
  const date='2026-12-31',time=new Date(date+'T09:00Z');
  for(const buyouts of [true,false]){
    const id=await registerSource(db,'melori','ozon','test',buyouts?'buyouts':'accruals');
    for(const n of [0,14,15,30])await put(id,shift(date,-n),new Date((n?'2026-12-30':'2026-12-31')+'T08:00Z'),empty);
    const plan=await financePlan(db,id,time,{buyouts,current:!buyouts});
    assert.ok(!plan.includes(date));
    assert.ok(plan.includes(shift(date,-14)));
    for(const n of [15,30])assert.equal(plan.includes(shift(date,-n)),buyouts);
    assert.ok(plan.includes(shift(date,-90)));
    assert.ok(!plan.includes(shift(date,-91)));
    assert.equal(plan.length,new Set(plan).size);
    assert.equal((await financePlan(db,id,new Date(date+'T10:00Z'),{current:true}))[0],date);
  }
  await assert.rejects(registerSource(db,'melori','ym','bad','logistics'));
});

test('Поздний выкуп открывает проверенный месяц. Оплата не добавляет начислений',async()=>{
  const stream=await registerSource(db,'droprise','ozon','late','buyouts');
  const status=async()=>(await financeCommand(db,'status')).find(s=>s.stream===stream&&s.month==='2026-11-01');
  await financePlan(db,stream,now);
  const month=calendar('2026-11-01','2026-11-30');
  for(const d of month.slice(1))await put(stream,d,now,empty);
  assert.equal((await status()).status,'incomplete');
  await put(stream,month[0],now,empty);
  assert.equal((await status()).status,'awaiting_report');
  const base={stream,month:'2026-11',lines:{},reference:'report-1'};
  await financeCommand(db,'control',base,now);
  assert.equal((await status()).status,'matched');
  const late=new Date('2026-12-18T10:00Z');
  await put(stream,day,late,one);
  await put(stream,day,late,one);
  assert.equal((await status()).status,'incomplete');
  const plan=await financePlan(db,stream,late,{buyouts:true});
  assert.equal(plan.filter(d=>d.startsWith('2026-11')).length,29);
  for(const d of month)if(d!==day)await put(stream,d,late,empty);
  assert.equal((await status()).status,'awaiting_report');
  await financeCommand(db,'control',{...base,reference:'report-2',lines:{buyout:1}},late);
  assert.equal((await status()).status,'discrepancy');
  await financeCommand(db,'control',{...base,reference:'report-3',lines:{buyout:400000}},new Date(+late+1000));
  assert.equal((await status()).status,'matched');
  const input={stream,day,operation:'a',cents:400000,receivedOn:'2026-12-26',reference:'bank-line-1'};
  await financeCommand(db,'expect',input,late);
  const later=new Date('2027-04-20T08:00Z');
  assert.ok((await financePlan(db,stream,later)).includes(day));
  await assert.rejects(financeCommand(db,'receipt',{...input,cents:1},later));
  await financeCommand(db,'receipt',input,later);
  await assert.rejects(financeCommand(db,'receipt',input,later));
  assert.ok(!(await financePlan(db,stream,later)).includes(day));
  assert.deepEqual((await status()).lines,{buyout:400000});
  const changes=(await db.query('select delta from app_private.finance_changes where stream=$1',[stream])).rows;
  assert.deepEqual(changes,[{delta:{added:['a'],changed:[],removed:[]}}]);
});

test('Дубли, исчезновение, коррекция и откат при ошибке записи',async()=>{
  assert.throws(()=>snapshot([['a','x',1],['a','x',2]]),/DUPLICATE/);
  const stream=await registerSource(db,'droprise','wb','droprise','test');
  const pair=snapshot([['a','buyout',400000,{units:2}],['b','other',10]]);
  await put(stream,day,now,pair);
  assert.equal(await put(stream,day,now,empty),false);
  assert.equal(await put(stream,day,now,one),false);
  assert.equal(await put(stream,day,now,one),true);
  await assert.rejects(atomic(db,async()=>{
    await reconcileDay(db,stream,day,now,pair);
    throw Error('ROLLBACK');
  }));
  const {rows}=await db.query('select revision,lines from app_private.finance_days where stream=$1',[stream]);
  assert.deepEqual(rows,[{revision:2,lines:{buyout:400000}}]);
  assert.deepEqual((await db.query('select delta from app_private.finance_changes where stream=$1',[stream])).rows[0].delta,
    {added:[],removed:['b'],changed:['a']});
});

test('План Ozon обновляет старые срезы обоих кабинетов, повторный запуск берёт следующие даты',async()=>{
  for(const [project,table,id] of [['droprise','droprise_settings','738786'],['melori','settings','2175209']]){
    await db.query(`insert into ${table}(key,value) values ('ozCfg',$1)`,[JSON.stringify({clientId:id,apiKey:'fixture'})]);
    await db.query(`insert into app_private.stock_snapshots(project,marketplace,snapshot_day,account_id,started_at,payload)
      values ($1,'ozon','2026-12-10',$2,now(),$3)`,[project,id,JSON.stringify({products:[{sku:1,offer_id:'abc'}]})]);
    const calls=[];
    const fetcher=async(url,opt)=>{
      assert.equal(opt.headers['Client-Id'],id);
      const {date}=JSON.parse(opt.body);
      calls.push(date);
      return Response.json({accruals:[{date,accrual_id:1,total_amount:{amount:'12.34',currency:'RUB'},non_item_fee:{type_id:25}}]});
    };
    for(let i=0;i<2;i++)await syncLogistics(db,project,[],{scheduled:true,now,fetcher,logger:{error:(event,data)=>assert.fail(JSON.stringify(data))}});
    assert.equal(new Set(calls).size,24);
    const {rows}=await db.query('select lines from app_private.finance_days where stream=$1',[''+project+'/ozon/'+id+'/accruals']);
    assert.equal(rows.length,24);
    assert.deepEqual(rows[0].lines,{'fee:25':1234});
  }
});

test('WB по обоим проектам сохраняет отчёт после последней страницы, пропущенный день не обнуляется',async()=>{
  for(const project of ['melori','droprise']){
    const table=project==='melori'?'settings':'droprise_settings';
    await db.query(`insert into ${table}(key,value) values ('wbApiKey',$1)`,[JSON.stringify('fixture')]);
    const row={rrdId:1,nmId:280,rrDate:'2026-12-09',currency:'RUB',sellerOperName:'Продажа',docTypeName:'Продажа',
      quantity:1,retailAmount:2000,forPay:1500,deliveryService:0,paidStorage:0,paidAcceptance:0,penalty:0,deduction:0,additionalPayment:0, cashbackAmount:0,cashbackCommissionChange:0,cashbackDiscount:0};
    const run=async(at,rows)=>refreshWbFinance(db,project,project,'fixture',{now:at,wait:async()=>{},
      fetcher:async(url,opt)=>JSON.parse(opt.body).rrdId||!rows.length?new Response(null,{status:204}):Response.json(rows)});
    await run(now,[row]);
    await run(new Date('2026-12-11T09:00Z'),[]);
    const {rows}=await db.query(`select value from ${table} where key='wbFinanceDay:2026-12-09'`);
    assert.equal(rows[0].value.items['280'].accruals.amountCents,150000);
  }
});

test('При изменении начисления повторно считаются только затронутые дни ROI, сбой не снимает задачу',async()=>{
  for(const market of ['wb','ozon']) {
    const source=market==='wb'?'daily':'accruals';
    const id=await registerSource(db,'droprise',market,'droprise',source);
    const d='2026-12-03';
    await put(id,d,now,one);
    await put(id,d,now,snapshot([['a','fees',-1234]]));
    const refresh=cb=>recalculateFinance(db,'droprise',market,'2026-12-31',cb);
    await assert.rejects(refresh(()=>{throw Error('test');}));
    await refresh(dates=>assert.deepEqual([...dates],calendar(market==='wb'?d:'2026-12-04','2026-12-17')));
    await refresh(dates=>assert.equal(dates.size,0));
  }
});

test('Отчёт по выкупам Ozon догружается за 16-й день, без второго запроса после перезапуска',async t=>{
  const id=await registerSource(db,'melori','ozon','2175209','buyouts');
  await db.query(`insert into settings(key,value) values ('ozCfg',$1) on conflict(key) do update set value=excluded.value`,
    [JSON.stringify({clientId:'2175209',apiKey:'fixture'})]);
  for(const date of await financePlan(db,id,now,{buyouts:true}))if(date!==day)await put(id,date,now,empty);
  const api=t.mock.method(globalThis,'fetch',async(url,opt)=>{
    assert.deepEqual(JSON.parse(opt.body),{date_from:day,date_to:day});
    assert.equal(opt.headers['Client-Id'],'2175209');
    return Response.json({products:[{sku:1,posting_number:'a',quantity:1,amount:'4000',seller_price_per_instance:'4200'}]});
  });
  for(let i=0;i<2;i++)await syncBuyoutProject(db,'melori','2026-12-10',new Map(),new AbortController().signal,
    {info(){},error:(k,v)=>assert.fail(JSON.stringify(v))},now);
  assert.equal(api.mock.callCount(),1);
  const {rows}=await db.query('select entries from app_private.ozon_buyout_days where project=$1 and operation_day=$2',['melori',day]);
  assert.equal(rows[0].entries[0].cents,400000);
  await financeCommand(db,'recheck',{stream:id,month:'2026-11'},new Date(+now+1000));
  assert.equal((await financePlan(db,id,new Date(+now+2000),{buyouts:true})).length,30);
});
