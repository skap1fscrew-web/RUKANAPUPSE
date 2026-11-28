import pg from 'pg';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const source=process.env.SOURCE_DATABASE_URL,destination=process.argv[2];
if(!source||!destination)throw new Error('Нужны SOURCE_DATABASE_URL основной базы и путь к защищённому снимку');
const url=new URL(source);
if(!url.hostname.includes('ubfqwbdvrynbmydmcysp')&&!decodeURIComponent(url.username).endsWith('.ubfqwbdvrynbmydmcysp'))throw new Error('Разрешён только основной проект RNP. Zakupki исключён.');
const ssl={rejectUnauthorized:true};
if(process.env.SOURCE_DATABASE_CA_FILE)ssl.ca=await readFile(process.env.SOURCE_DATABASE_CA_FILE,'utf8');
const client=new pg.Client({connectionString:source,ssl,connectionTimeoutMillis:15000,statement_timeout:120000});
try {
 await client.connect();
 const result=await client.query(await readFile(new URL('./export-snapshot.sql',import.meta.url),'utf8'));
 const snapshot=result.rows[0].snapshot;
 const payload=JSON.stringify(snapshot);
 await writeFile(destination,payload,{mode:0o600,flag:'wx'});
 console.log(JSON.stringify({file:destination,sha256:createHash('sha256').update(payload).digest('hex'),tables:Object.fromEntries(Object.entries(snapshot.tables).map(([k,v])=>[k,v.length])),users:snapshot.users.length}));
}finally{await client.end();}
