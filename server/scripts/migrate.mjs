import pg from 'pg';
import {readFile} from 'node:fs/promises';
if(!process.env.DATABASE_URL)throw new Error('Нужен DATABASE_URL целевой базы');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined});
try {
 const client=await pool.connect();
 try {await client.query('BEGIN');await client.query(await readFile(new URL('../sql/001-core.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/002-blogger.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/003-stock-history.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/004-price-history.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/005-wb-price-history.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/006-logistics-history.sql',import.meta.url),'utf8'));await client.query(await readFile(new URL('../sql/007-redemption-history.sql',import.meta.url),'utf8'));await client.query('COMMIT');console.log('Схема AllPlugs подготовлена');}
 catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}finally{await pool.end();}
