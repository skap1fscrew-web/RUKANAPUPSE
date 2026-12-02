import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {OZON_MOSKVIN,summarizeOzonFinance,validOzonFinanceRange} from '../ozon-finance-summary.mjs';

if (process.argv.length!==3 || !process.env.DATABASE_URL) throw new Error('Вызов: DATABASE_URL=… node server/scripts/import-ozon-finance.mjs <снимок.json>');
const pilot=JSON.parse(await readFile(process.argv[2],'utf8'));
if (pilot.version!==1 || Object.entries(OZON_MOSKVIN).some(([key,value])=>pilot[key]!==value) ||
  pilot.daily?.length!==31 || new Set(pilot.daily.map(row=>row.day)).size!==31 ||
  pilot.daily.some(row=>!validOzonFinanceRange(row.day,row.day))) throw new Error('Файл не является снимком Ozon ИП Москвин за октябрь');
for (const day of pilot.daily) summarizeOzonFinance(pilot,day.day,day.day);
const {totals}=summarizeOzonFinance(pilot,pilot.from,pilot.to);
const ssl=process.env.PGSSL==='true'?{rejectUnauthorized:true,...(process.env.PGSSLROOTCERT?{ca:await readFile(process.env.PGSSLROOTCERT,'utf8')}:{})}:undefined;
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl,max:1,connectionTimeoutMillis:10000});
try {
  const connection=await pool.connect();
  try {
    await connection.query('begin');
    const config=(await connection.query("select value->>'clientId' as account from droprise_settings where key='ozCfg'")).rows[0];
    if (config?.account!==pilot.accountId) throw new Error('Кабинет Дропрайс в целевой базе отличается от кабинета снимка');
    await connection.query(await readFile(new URL('../sql/008-ozon-finance-pilots.sql',import.meta.url),'utf8'));
    await connection.query(`
      insert into app_private.ozon_finance_pilots(project,account_id,month,payload)
      values ($1,$2,$3,$4)
      on conflict(project,account_id,month) do update
      set payload=excluded.payload, loaded_at=now()
      where ozon_finance_pilots.payload is distinct from excluded.payload
    `,[pilot.project,pilot.accountId,pilot.from,JSON.stringify(pilot)]);
    await connection.query('commit');
    console.log(JSON.stringify({period:[pilot.from,pilot.to],transactions:totals.transactions,financeCents:totals.financeCents}));
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally { connection.release(); }
} finally { await pool.end(); }
