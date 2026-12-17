import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {runQuery} from '../data.mjs';

test('Планы общие в проекте, изолированы по товарам, защищены от старой вкладки',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create table settings(key text primary key,value jsonb,updated_at timestamptz default now());create table droprise_settings (like settings including all)');
    const pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
    const {outputFiles}=await build({entryPoints:[fileURLToPath(new URL('../../src/lib/cloud.js',import.meta.url))],bundle:true,format:'esm',write:false});
    async function person(email){
      const real=globalThis.fetch;
      try {
        globalThis.fetch=async(path,options)=>{
          const data=path.endsWith('session')?{user:{email}}:path.endsWith('events')?{cursor:'0'}:
            {data:await runQuery(pool,JSON.parse(options.body),email)};
          return Response.json(data);
        };
        return (await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64')+'#'+email)).createProjectCloud;
      } finally {globalThis.fetch=real;}
    }
    const a=await person('a@example.test'), b=await person('b@example.test');
    const first={icon:'crown',text:'Топ'},next={icon:'rocket',text:'Тест'};
    assert.deepEqual(await a().saveProductPlan('p1',null,first),first);
    assert.deepEqual(await b().saveProductPlan('p1',first,next),next);
    await assert.rejects(a().saveProductPlan('p1',first,first),/уже изменён/);
    await a('droprise').saveProductPlan('p1',null,first);
    await a().saveProductPlan('p2',null,first);
    assert.deepEqual((await db.query("select value from settings where key='productPlan:p1'")).rows[0].value,next);
  } finally {await db.close();}
});
