import {fetchOzonFinanceSource,moneyCents} from './logistics-history.mjs';
import {loadOzonFinancePilot,ozonSellerTotalCents,OZON_MOSKVIN,validOzonFinanceRange} from './ozon-finance-summary.mjs';
import {salesWithCoinvestment} from './ozon-rnp-tax.mjs';

function skuCodes(products) {
  const index = new Map();
  for (const product of products) {
    if (!product.offer_id) continue;
    for (const raw of [product.sku,...(product.sources ?? []).map(source=>source.sku)]) {
      if (!raw) continue;
      const sku = String(raw);
      const prior = index.get(sku);
      index.set(sku,index.has(sku) && prior !== product.offer_id ? null : product.offer_id);
    }
  }
  return index;
}

function daySales(accruals,daily,links,requireFinanceTotals) {
  const sales = new Map();
  const seen = new Set();
  let financeCents = 0;
  for (const row of accruals) {
    const id = String(row.accrual_id ?? '');
    if (row.date !== daily.day || !id || seen.has(id)) throw new Error('DUPLICATE_OR_DATE');
    seen.add(id);
    financeCents += moneyCents(row.total_amount);
    for (const product of row.posting?.products ?? []) {
      const commission = product.commission;
      if (!commission) continue;
      const cents = moneyCents(commission.sale_amount);
      if (!cents) continue;
      const code = links.get(String(product.sku));
      const units = Number(product.quantity);
      const withCoinvestment = salesWithCoinvestment(commission,cents);
      if (!code || !Number.isSafeInteger(units) || units < 1 || withCoinvestment == null) throw new Error('UNVERIFIED_SALE');
      const item = sales.get(code) ?? {sold:0,returned:0,netCents:0,salesCents:0,salesWithCoinvestmentCents:0,beforeSppCents:0};
      const sellerCents = ozonSellerTotalCents(commission.seller_price,cents);
      item.beforeSppCents = item.beforeSppCents===null||sellerCents===null ? null : item.beforeSppCents+sellerCents;
      if (cents > 0) {
        item.sold += units;
        item.salesCents += cents;
      } else item.returned += units;
      item.netCents += cents;
      item.salesWithCoinvestmentCents += withCoinvestment;
      sales.set(code,item);
    }
  }
  if (requireFinanceTotals && (financeCents !== daily.financeCents || seen.size !== daily.transactions)) {
    throw new Error('DAILY_FINANCE_MISMATCH');
  }
  return sales;
}

export async function enrichOzonOctoberSales(pilot,catalogue,fetchDay,fetchMissingProducts,{requireFinanceTotals=true}={}) {
  const links = skuCodes(catalogue);
  const dailyProducts = new Map();
  for (const record of pilot.products) {
    if (!record.sold && !record.returned) continue;
    if (!dailyProducts.has(record.day)) dailyProducts.set(record.day,new Map());
    dailyProducts.get(record.day).set(record.code,record);
  }

  const changes = new Map();
  for (const daily of pilot.daily) {
    const accruals = await fetchDay(daily.day);
    if (fetchMissingProducts) {
      const missing = new Set();
      for (const row of accruals) for (const product of row.posting?.products ?? []) {
        if (Number(product.commission?.sale_amount?.amount) && !links.get(String(product.sku))) missing.add(String(product.sku));
      }
      if (missing.size) {
        const found = skuCodes(await fetchMissingProducts([...missing]));
        for (const sku of missing) if (found.get(sku)) links.set(sku,found.get(sku));
      }
    }
    const rows = daySales(accruals,daily,links,requireFinanceTotals);
    const expected = dailyProducts.get(daily.day) ?? new Map();
    if (rows.size !== expected.size) throw new Error('SALE_COVERAGE_MISMATCH');
    for (const [code,row] of rows) {
      const saved = expected.get(code);
      const netCents = Object.values(saved?.lines.realization ?? {}).reduce((sum,cents)=>sum+cents,0);
      if (!saved || saved.sold !== row.sold || saved.returned !== row.returned || netCents !== row.netCents ||
        (saved.salesCents != null && saved.salesCents !== row.salesCents) ||
        (saved.salesWithCoinvestmentCents != null && saved.salesWithCoinvestmentCents !== row.salesWithCoinvestmentCents)) {
        throw new Error('PRODUCT_FINANCE_MISMATCH');
      }
      changes.set(saved,{
        ...(row.sold > 0 ? {salesCents:row.salesCents} : {}),
        salesWithCoinvestmentCents:row.salesWithCoinvestmentCents,
        beforeSppCents:row.beforeSppCents ?? saved.beforeSppCents ?? null,
      });
    }
  }
  if (changes.size !== [...dailyProducts.values()].reduce((sum,records)=>sum+records.size,0)) {
    throw new Error('OCTOBER_COVERAGE_MISMATCH');
  }
  return {...pilot,products:pilot.products.map(record => changes.has(record) ? {...record,...changes.get(record)} : record)};
}

function needsSales(record) {
  return (record.sold > 0 && record.salesCents == null) ||
    ((record.sold > 0 || record.returned > 0) &&
      (record.salesWithCoinvestmentCents == null || !Object.hasOwn(record,'beforeSppCents')));
}

async function backfill(pool,fetcher,logger) {
  const connection = await pool.connect();
  try {
    if (!(await connection.query('select pg_try_advisory_lock(74380936) as locked')).rows[0].locked) return;
    try {
      const {project,accountId,from} = OZON_MOSKVIN;
      const pilot = await loadOzonFinancePilot(connection);
      if (!pilot?.payload.products.some(needsSales)) return;
      const {daily} = pilot.payload;
      if (daily.length !== 31 || new Set(daily.map(record=>record.day)).size !== 31 ||
        daily.some(record=>!validOzonFinanceRange(record.day,record.day))) throw new Error('INVALID_PILOT_PERIOD');
      const config = (await connection.query("select value from droprise_settings where key='ozCfg'")).rows[0]?.value;
      if (String(config?.clientId) !== accountId || !config.apiKey) throw new Error('ACCOUNT_MISMATCH');
      const catalogue = (await connection.query(`
        select payload->'products' as products from app_private.stock_snapshots
        where project=$1 and marketplace='ozon' and account_id=$2 order by snapshot_day desc limit 1
      `,[project,accountId])).rows[0]?.products;
      if (!catalogue?.length) throw new Error('NO_CATALOGUE');
      const fetchMissingProducts = async skus => {
        const products = [];
        for (let offset=0; offset<skus.length; offset+=100) {
          const sku = skus.slice(offset,offset+100).map(Number);
          if (!sku.every(id=>Number.isSafeInteger(id) && id > 0)) throw new Error('INVALID_SKU');
          const response = await fetchOzonFinanceSource(config,'/v3/product/info/list',{sku},fetcher);
          if (!Array.isArray(response.items)) throw new Error('INVALID_CATALOGUE');
          products.push(...response.items);
        }
        return products;
      };
      const failures = {};
      const productDays = new Map(daily.map(record=>[record.day,[]]));
      for (const record of pilot.payload.products) productDays.get(record.day).push(record);
      const changes = new Map();
      for (const record of daily) {
        const products = productDays.get(record.day);
        if (!products.some(needsSales)) continue;
        try {
          const fixed = await enrichOzonOctoberSales({daily:[record],products},catalogue,
            async day=>{
              const saved=(await connection.query(`select payload->'accruals' as rows
                from app_private.ozon_logistics_days where project=$1 and accrual_day=$2
                and payload->>'accountId'=$3 and payload->>'source'='/v1/finance/accrual/by-day'`,
                [project,day,accountId])).rows[0];
              if(!Array.isArray(saved?.rows))throw Error('WAITING_FOR_HISTORY');
              return saved.rows;
            },fetchMissingProducts,{requireFinanceTotals:false});
          for (const [index, product] of products.entries()) changes.set(product,fixed.products[index]);
        } catch (error) {
          failures[record.day] = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'ERROR';
          if (['LOGISTICS_HTTP_401','LOGISTICS_HTTP_403','LOGISTICS_HTTP_429'].includes(failures[record.day])) break;
        }
      }
      const updated = {...pilot.payload,products:pilot.payload.products.map(product=>changes.get(product) ?? product),
        salesBackfill:{failed:failures}};
      const result = await connection.query(`
        update app_private.ozon_finance_pilots set payload=$4::jsonb, loaded_at=now()
        where project=$1 and account_id=$2 and month=$3::date and payload=$5::jsonb
          and exists(select 1 from droprise_settings where key='ozCfg' and value->>'clientId'=$2)
      `,[project,accountId,from,JSON.stringify(updated),JSON.stringify(pilot.payload)]);
      if (result.rowCount !== 1) throw new Error('SNAPSHOT_CHANGED');
      logger.info('ozon_october_sales_enriched',{updated:changes.size,failed:failures});
    } finally {await connection.query('select pg_advisory_unlock(74380936)');}
  } finally {connection.release();}
}

export function startOzonOctoberSalesBackfill(pool,{enabled=true,fetcher=fetch,logger=console}={}) {
  if (!enabled) return () => {};
  let running=false;
  const tick=()=>{
    if(running)return;
    running=true;
    backfill(pool,fetcher,logger).catch(error => {
      const reason = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'ERROR';
      logger.error('ozon_october_sales_backfill_failed',reason);
    }).finally(()=>{running=false;});
  };
  const initial=setTimeout(tick,15000);
  const timer=setInterval(tick,3600000);
  initial.unref();
  timer.unref();
  return () => {clearTimeout(initial);clearInterval(timer);};
}
