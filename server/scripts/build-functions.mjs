import {build} from 'esbuild';
import {readdir,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../supabase/functions/',import.meta.url));
const out=fileURLToPath(new URL('../functions/',import.meta.url));
await mkdir(out,{recursive:true});
for(const name of await readdir(root)) {
 if(name.startsWith('_'))continue;
 await build({entryPoints:[`${root}${name}/index.ts`],outfile:`${out}${name}.mjs`,bundle:true,format:'esm',platform:'node',target:'node22',
 banner:{js:'let handler; const Deno={env:{get:key=>process.env[key]},serve:fn=>{handler=fn;}};'},
 footer:{js:'export default handler;'},
 plugins:[{name:'deno-http',setup(b){b.onResolve({filter:/^https:\/\/deno\.land\/std@[^/]+\/http\/server\.ts$/},()=>({path:'serve',namespace:'shim'}));b.onLoad({filter:/.*/,namespace:'shim'},()=>({contents:'export const serve=fn=>{handler=fn;};'}));}}]});
}
console.log('Обработчики интеграций собраны');
