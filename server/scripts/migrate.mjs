import pg from 'pg';
import {readFile} from 'node:fs/promises';
if(!process.env.DATABASE_URL)throw new Error('Нужен DATABASE_URL целевой базы');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined});
try {
 const client=await pool.connect();
 const migrations=[
  '001-core.sql','002-blogger.sql','003-stock-history.sql','004-price-history.sql',
  '005-wb-price-history.sql','006-logistics-history.sql','007-redemption-history.sql','008-ozon-finance-pilots.sql','009-ozon-sale-costs.sql',
  '010-ozon-buyout-days.sql','011-product-abc-review.sql',
  '008-buyer-price-history.sql','012-ai-read.sql','013-ai-mcp.sql','014-finance.sql',
 ];
 try {
  await client.query('BEGIN');
  for (const migration of migrations) {
   await client.query(await readFile(new URL('../sql/'+migration,import.meta.url),'utf8'));
  }
  await client.query('COMMIT');
  console.log('Схема AllPlugs подготовлена');
 } catch (error) {
  await client.query('ROLLBACK');
  throw error;
 } finally {client.release();}
}finally{await pool.end();}
