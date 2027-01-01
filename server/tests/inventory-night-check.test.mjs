import test from 'node:test';
import assert from 'node:assert/strict';
import {checkInventoryNight,inspectInventoryNight} from '../inventory-night-check.mjs';

const day='2026-12-05';
function fixture(){
  const snapshots=['droprise','melori'].flatMap(project=>['ozon','wb'].map(marketplace=>({
    project,marketplace,captured_at:day+'T20:59:30Z',source:'v1/analytics/stocks',
  })));
  const attempts=[];
  const byProject={
    droprise:{directYmStock:{capturedAt:day+'T20:59:30Z'},cost:{items:{'05532':{quantity:11,average:2061.71}}}},
    melori:{cost:{items:{}}},
  };
  let sent;
  const db={release(){},async query(sql,params){
    if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
    if(sql.includes('from app_private.stock_snapshots'))return {rows:snapshots};
    if(sql.includes('from app_private.stock_snapshot_attempts'))return {rows:attempts};
    if(sql.includes("key='tgLinks'"))return {rows:[{value:{owner:123}}]};
    if(sql.includes('from public.settings where key=$1'))return {rows:sent?[{value:sent}]:[]};
    if(sql.includes('insert into public.settings')){sent=JSON.parse(params[1]);return {rows:[]};}
    const config=byProject[sql.includes('droprise_settings')?'droprise':'melori'];
    if(sql.includes('where key = any'))return {rows:Object.entries(config).map(([key,value])=>({
      key:key==='directYmStock'?key+':'+day:key,value,
    }))};
    if(sql.includes('key between')&&config.cost)return {rows:[{key:'inventoryCost:'+day,value:{
      day,version:2,direct:true,stock:{own:{}},...config.cost,
    }}]};
    return {rows:[]};
  }};
  return {snapshots,attempts,byProject,db,pool:{connect:async()=>db}};
}

test('Полная ночная запись не создаёт уведомления',async()=>{
  assert.deepEqual(await inspectInventoryNight(fixture().db,day),{issues:[],awaitingCost:false});
});

test('Резерв Ozon, ошибки API и пропуск себестоимости различаются в одном сообщении',async()=>{
  const {snapshots,attempts,byProject,pool}=fixture();
  snapshots.find(row=>row.project==='droprise'&&row.marketplace==='ozon').captured_at=day+'T20:50:12Z';
  snapshots.splice(snapshots.findIndex(row=>row.project==='melori'&&row.marketplace==='ozon'),1);
  attempts.push({project:'droprise',marketplace:'ozon',status:'error',error_code:'HTTP_429'});
  attempts.push({project:'melori',marketplace:'ozon',status:'error',error_code:'STOCK_DAY_ENDED'});
  byProject.droprise.cost.items['05532']={quantity:11,reason:'Не хватает проведённых приёмок'};
  delete byProject.melori.cost;
  const messages=[];
  const options={day,profileId:'owner',clock:()=>new Date('2026-12-06T00:25:00+03:00'),
    send:async (...message)=>{messages.push(message);}};
  assert.equal((await checkInventoryNight(pool,options)).status,'sent');
  assert.equal((await checkInventoryNight(pool,options)).status,'already_sent');
  assert.equal(messages.length,1);
  assert.equal(messages[0][0],123);
  assert.match(messages[0][1],/резервный снимок на 23:50 МСК.*HTTP 429/);
  assert.match(messages[0][1],/не хватает проведённых приёмок .*05532/);
  assert.match(messages[0][1],/Мелори\nOzon — загрузка не завершилась до конца окна/);
  assert.match(messages[0][1],/отсутствуют снимки: Ozon/);
});

test('Сбой Telegram сохраняет возможность повторной доставки',async()=>{
  const {pool,snapshots}=fixture();
  snapshots.pop();
  const options={day,profileId:'owner',clock:()=>new Date('2026-12-06T01:00:00+03:00')};
  await assert.rejects(checkInventoryNight(pool,{...options,send:async()=>{throw Error('TELEGRAM');}}),/TELEGRAM/);
  assert.equal((await checkInventoryNight(pool,{...options,send:async()=>{}})).status,'sent');
});

test('Сохраняет причины всех попыток и показывает ранний резерв',async()=>{
 const {snapshots,attempts,db}=fixture();
 snapshots[0].captured_at=day+'T20:00:15Z';
 for(const [time,error_code] of [['20:59:59','STOCK_DAY_ENDED'],['20:50:01','HTTP_500'],['20:40:09','OZON_ANALYTICS_HTTP_429']]){
  attempts.push({project:'droprise',marketplace:'ozon',started_at:day+'T'+time+'Z',status:'error',error_code});
 }
 const text=(await inspectInventoryNight(db,day)).issues.join(' ');
 assert.match(text,/23:40:09.*analytics.*429/);
 assert.match(text,/23:50:01.*500/);
 assert.match(text,/23:59:59.*окна/);
 assert.match(text,/резервный снимок на 23:00/);
});
