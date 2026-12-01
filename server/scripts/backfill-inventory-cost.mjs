import pg from 'pg';
import {calculateCostDay} from '../inventory-cost.mjs';
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{
 const from=process.argv[2]||'2026-11-18',to=process.argv[3]||'2026-11-30';
 for(let date=new Date(to+'T00:00:00Z');date>=new Date(from+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-1))for(const project of ['droprise','melori']){
  const day=date.toISOString().slice(0,10),table=project==='melori'?'settings':'droprise_settings';
  if((await pool.query(`select 1 from ${table} where key=$1 and value->>'version'='2'`,['inventoryCost:'+day])).rowCount)continue;
  console.log(JSON.stringify(await calculateCostDay(pool,project,day)));
 }
}finally{await pool.end();}
