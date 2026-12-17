import test from 'node:test';
import assert from 'node:assert/strict';
import { watchWriteMode } from '../src/lib/writeMode.js';

test('После ошибки и режима чтения запись включается только по ответу Timeweb', async () => {
  const timers = new Map(), modes = [];
  const replies = [null, {}, {readOnly:true}, {readOnly:false}];
  const scope = Object.assign(new EventTarget(), {
    setTimeout(fn, delay) { timers.set(delay, fn); return delay; },
    clearTimeout(id) { timers.delete(id); },
    async fetch() {
      const result = replies.shift();
      if (!result) throw new Error('offline');
      return {ok:true, json:async () => result};
    }
  });
  const stop = watchWriteMode(mode => modes.push(mode), scope);
  await new Promise(setImmediate);
  assert.deepEqual(modes, []);
  await timers.get(5000)();
  assert.deepEqual(modes, []);
  await timers.get(5000)();
  assert.deepEqual(modes, [true]);
  await timers.get(30000)();
  assert.deepEqual(modes, [true,false]);
  stop();
  assert.equal(timers.size, 0);
});

test('Правка партии до подтверждения режима сохраняется после восстановления связи', async t => {
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    entryPoints:['src/lib/usePurchaseBatches.js'], bundle:true, write:false, format:'esm',
    plugins:[{name:'hooks',setup(b){
      b.onResolve({filter:/^react$/},()=>({path:'hooks',namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:
        'export const useRef=()=>globalThis.ref, useState=()=>[[],()=>{}], useEffect=fn=>globalThis.effects.push(fn);'}));
    }}]
  });
  const { usePurchaseBatches } = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
  const storage = new Map(), writes = [];
  globalThis.ref = {current:{initialized:false}};
  globalThis.effects = [];
  globalThis.window = new EventTarget();
  globalThis.sessionStorage = {getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  let cleanups = [];
  t.after(()=>{
    cleanups.forEach(fn=>fn?.());
    for (const key of ['ref','effects','sessionStorage','window']) delete globalThis[key];
  });
  function render(enabled) {
    cleanups.forEach(fn=>fn?.());
    effects.length = 0;
    const hook = usePurchaseBatches({draftKey:'draft',enabled, save:async (base,local)=>{writes.push(local);return local;}});
    cleanups = effects.map(fn=>fn());
    return hook;
  }
  const hook = render(false);
  hook.load([{id:'spring',qty:50}]);
  hook.edit([{id:'spring',qty:75}]);
  render(false);
  assert.equal(window.dispatchEvent(new Event('beforeunload',{cancelable:true})),false);
  assert.equal(window.dispatchEvent(new Event('allplugs:before-update',{cancelable:true})),false);
  assert.equal(writes.length,0);
  assert.equal(JSON.parse(storage.get('draft')).local[0].qty,75);
  render(true);
  await new Promise(resolve=>setTimeout(resolve,700));
  assert.deepEqual(writes,[[{id:'spring',qty:75}]]);
  assert.equal(storage.size,0);
});
