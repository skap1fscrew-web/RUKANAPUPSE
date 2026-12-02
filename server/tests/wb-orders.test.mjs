import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler from '../functions/wb-orders.mjs';
const request=body=>new Request('https://internal/functions/v1/wb-orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'test',...body})});
test('WB: один запрос периода даёт заказы, суммы и нулевые дни без задвоения артикулов',async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url)=>{calls.push(String(url));return Response.json([
 {date:'2020-01-02T10:00:00',supplierArticle:'10',nmId:10,priceWithDisc:100,finishedPrice:80},
 {date:'2020-01-02T11:00:00',supplierArticle:'0002',nmId:20,priceWithDisc:200,finishedPrice:120},
 {date:'2020-01-02T12:00:00',supplierArticle:'0002',nmId:20,priceWithDisc:200,isCancel:true},
 {date:'2019-12-31T12:00:00',nmId:10,priceWithDisc:500},
 {date:'2020-01-04T12:00:00',nmId:10,priceWithDisc:500}
 ]);};
 try{const r=await handler(request({dateFrom:'2020-01-01',dateTo:'2020-01-03',nmIds:[10,20],includeSums:true}));assert.equal(r.status,200);const data=await r.json();assert.equal(calls.length,1);assert.equal(new URL(calls[0]).searchParams.get('dateFrom'),'2020-01-01');assert.equal(new URL(calls[0]).searchParams.get('flag'),'0');assert.equal(data.counts['10:2020-01-02'],1);assert.equal(data.counts['20:2020-01-02'],1);assert.equal(data.counts['0002:2020-01-02'],1);assert.equal(data.counts['10:2020-01-03'],0);assert.equal(data.counts['10:2020-01-04'],undefined);assert.equal(data.sums['10:2020-01-02'],100);assert.equal(data.sums['10:2020-01-02:f'],80);assert.equal(data.sums['20:2020-01-02:n'],1);assert.equal(data.sums['20:2020-01-02:fn'],1);assert.equal(data.sums['10:2020-01-03:fn'],0);}finally{globalThis.fetch=original;}
});
test('WB: старый контракт day выбирает конкретный день с flag=1',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async url=>{assert.equal(new URL(url).searchParams.get('dateFrom'),'2020-01-02');assert.equal(new URL(url).searchParams.get('flag'),'1');return Response.json([]);};
 try{assert.deepEqual(await(await handler(request({day:'2020-01-02',nmIds:[10]}))).json(),{'10:2020-01-02':0});}finally{globalThis.fetch=original;}
});
test('WB: пропущенный период и будущая дата не создают скрытый запрос за 30 дней',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Не должен вызываться');};try{assert.equal((await handler(request({}))).status,400);assert.equal((await handler(request({day:'2099-01-01'}))).status,400);}finally{globalThis.fetch=original;}
});
test('WB: 429 сохраняет Retry-After, ошибка не превращается в пустые успешные данные',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>new Response('limited',{status:429,headers:{'Retry-After':'60'}});try{const r=await handler(request({day:'2020-01-02'}));assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'60');assert.equal((await r.json()).counts,undefined);}finally{globalThis.fetch=original;}
});
