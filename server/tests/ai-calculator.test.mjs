import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculate} from '../ai-calculator.mjs';
import {analyticsTools} from '../ai-mcp.mjs';
const v={price:2000,cost:500,spp:25,commission:20,acquiring:1,tax:8,drr:3,logistics:100,brand:0,stars:0,packaging:0};
for(const m of ['ozon','wb','ym'])test(m+' · расчёт цены, ROI, маржи, пропуски',()=>{
  const at=price=>calculate(m,{...v,price},{});
  assert.equal(at(2000).profitRub,800);
  assert.equal(at(2000).marginPercent,40);
  assert.equal(at(2000).roiPercent,160);
  assert.equal(calculate(m,v,{targetRoi:160}).priceBeforeSppRub,2000);
  const price=calculate(m,v,{targetMargin:15}).priceBeforeSppRub;
  assert.equal(price,1091);
  assert.ok(at(price-1).marginPercent<15);
  assert.ok(at(price).marginPercent>=15);
  assert.ok(calculate(m,v,{targetMargin:70}).error);
  assert.deepEqual(calculate(m,{...v,drr:null},{targetMargin:15}).missing,['drr']);
});
test('MCP · дробная цель передаётся числом, права проверяются',async()=>{
 const context={project:'droprise',markets:['ozon'],scopes:['profit','ads','costs']};
 assert.ok(!analyticsTools(context).tools.some(t=>t.name==='allplugs_calculator'));
 const m=analyticsTools({...context,scopes:[...context.scopes,'calculator'],read:async path=>{
   assert.match(path,/targetMargin=15.5/);
   return Response.json({project:context.project,market:'ozon'});
 }});
 assert.ok(!(await m.call({name:'allplugs_calculator',arguments:{market:'ozon',code:'06279',targetMargin:15.5}})).isError);
});
