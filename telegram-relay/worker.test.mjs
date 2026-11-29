import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRelay} from './worker.mjs';
const env={TG_BOT_TOKEN:'123:test-token'};
const request=(path,token='123:test-token',body='{}')=>new Request('https://relay.example/'+path,{method:'POST',headers:{'content-type':'application/json','x-bot-token':token},body});
test('Шлюз не допускает посторонние запросы и методы',async()=>{
 let called=0;const relay=createRelay(async()=>{called++;return Response.json({ok:true})});
 assert.equal((await relay(request('sendMessage','bad'),env)).status,403);
 assert.equal((await relay(request('getUpdates'),env)).status,404);
 assert.equal((await relay(request('sendMessage','123:test-token','invalid'),env)).status,400);
 assert.equal(called,0);
});
test('Шлюз отправляет разрешённый запрос только в Telegram',async()=>{
 let destination,body;
 const relay=createRelay(async(url,init)=>{destination=url;body=init.body;return Response.json({ok:true,result:{}})});
 const response=await relay(request('sendMessage','123:test-token',JSON.stringify({chat_id:1,text:'Тест'})),env);
 assert.equal(response.status,200);
 assert.equal(destination,'https://api.telegram.org/bot123:test-token/sendMessage');
 assert.deepEqual(JSON.parse(body),{chat_id:1,text:'Тест'});
});
test('Webhook принимает только секрет Telegram и пересылает в AllPlugs',async()=>{
 let destination,init,called=0;
 const relay=createRelay(async(url,options)=>{called++;destination=url;init=options;return Response.json({ok:true})});
 const config={...env,TG_WEBHOOK_SECRET:'webhook-secret',APP_WEBHOOK_URL:'https://allplugs.ru/functions/v1/tg-webhook'};
 const webhook=secret=>new Request('https://relay.example/webhook',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:'{"update_id":1}'});
 assert.equal((await relay(webhook('wrong'),config)).status,403);
 assert.equal(called,0);
 assert.equal((await relay(webhook('webhook-secret'),config)).status,200);
 assert.equal(destination,config.APP_WEBHOOK_URL);
 assert.equal(init.headers['x-telegram-bot-api-secret-token'],'webhook-secret');
 assert.equal(init.body,'{"update_id":1}');
});
