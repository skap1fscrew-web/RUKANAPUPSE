import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchRelease } from '../src/lib/releaseWatch.js';

test('Обновление ждёт стабильного релиза, простоя и сохранения правок', async t => {
  const scope = new EventTarget(), doc = new EventTarget();
  let tick, file = '/assets/new.js', reloads = 0, busy = true;
  const script = name => ({getAttribute:()=>name});
  doc.querySelector = selector => selector.startsWith('script') ? script('/assets/old.js') : null;
  Object.assign(scope, {
    document:doc,navigator:{onLine:true},location:{reload:()=>reloads++},
    setInterval:fn=>{tick=fn;}, fetch:async()=>({ok:true,text:async()=>file})
  });
  const original = globalThis.DOMParser;
  globalThis.DOMParser = class { parseFromString(name){return {querySelector:()=>script(name)};} };
  t.after(()=>{globalThis.DOMParser=original;});
  let now=100;
  t.mock.method(Date,'now',()=>now);
  scope.addEventListener('allplugs:before-update', e=>{if(busy)e.preventDefault();});
  watchRelease(scope);
  now+=40000;
  await tick();
  await tick();
  busy=false;
  file='/assets/old.js';
  await tick();
  file='/assets/final.js';
  await tick();
  doc.dispatchEvent(new Event('input'));
  await tick();
  now+=40000;
  doc.hidden=true;
  await tick();
  assert.equal(reloads,0);
  doc.hidden=false;
  await tick();
  assert.equal(reloads,1);
});
