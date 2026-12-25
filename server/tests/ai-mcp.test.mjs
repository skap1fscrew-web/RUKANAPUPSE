import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {serve} from '../scripts/ai-mcp-stdio.mjs';
import {analyticsTools} from '../ai-mcp.mjs';

const context={project:'droprise',markets:['ozon','wb','ym'],
  scopes:['products','stocks','purchases','tasks','summary','rnp','ads','profit']};

test('MCP · семь инструментов, выборка по артикулу, запрет записи и смены проекта',async()=>{
  const answers=[],paths=[];
  const args={market:'wb',from:'2026-12-01',to:'2026-12-07',code:'001'};
  const messages=[
    {method:'initialize',params:{protocolVersion:'2025-06-18'}},
    {method:'notifications/initialized',id:undefined},
    {method:'tools/list'},
    {method:'tools/call',params:{name:'allplugs_summary',arguments:args}},
    {method:'tools/call',params:{name:'allplugs_tasks',arguments:{project:'melori'}}},
    {method:'tools/call',params:{name:'allplugs_tasks',arguments:{assignee:'other'}}},
    {method:'tools/call',params:{name:'allplugs_products',arguments:{limit:101}}},
    {method:'tools/call',params:{name:'allplugs_../users'}},
    {method:'tools/write'}];
  const lines=messages.map((m,id)=>JSON.stringify({jsonrpc:'2.0',id,...m})+'\n');
  await serve(Readable.from(lines),{write:line=>answers.push(JSON.parse(line))},{...context,
    read:path=>{paths.push(path);return Response.json({project:'droprise',market:'wb',partial:true});}});
  assert.equal(answers[0].result.protocolVersion,'2025-06-18');
  assert.equal(answers[1].result.tools.length,7);
  assert.ok(answers[1].result.tools.every(t=>t.annotations.readOnlyHint && !t.inputSchema.additionalProperties));
  assert.equal(JSON.parse(answers[2].result.content[0].text).partial,true);
  assert.deepEqual(paths,['/api/ai/summary?project=droprise&market=wb&from=2026-12-01&to=2026-12-07&code=001']);
  for (const m of answers.slice(3,7)) assert.equal(m.result.isError,true);
  assert.equal(answers[7].error.code,-32601);
});

test('MCP · фильтрация инструментов, ответы при отказе и сетевой ошибке',async()=>{
  const {tools,call}=analyticsTools({...context,scopes:['tasks','stocks'],markets:['wb'],
    read:async path=>{if(path.includes('tasks'))return new Response('HIDDEN',{status:401});throw Error('HIDDEN');}});
  assert.equal(tools.length,2);
  assert.deepEqual(tools[0].inputSchema.properties.market.enum,['wb']);
  for (const msg of [{name:'allplugs_products'},{name:'allplugs_tasks'},
    {name:'allplugs_stocks',arguments:{market:'wb',day:'2026-12-01'}}]) {
    const result=await call(msg);
    assert.equal(result.isError,true);
    assert.doesNotMatch(JSON.stringify(result),/HIDDEN/);
  }
});

test('MCP · цены только по отдельному разрешению',async()=>{
  const params={name:'allplugs_costs',arguments:{code:'06279'}};
  assert.equal((await analyticsTools(context).call(params)).isError,true);
  const result=await analyticsTools({...context,scopes:['costs'],read:async path=>{
    assert.equal(path,'/api/ai/costs?project=droprise&code=06279');
    return Response.json({project:context.project,items:[]});
  }}).call(params);
  assert.ok(!result.isError);
});
