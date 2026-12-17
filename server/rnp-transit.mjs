import {historyDay} from './history-policy.mjs';

// Из журнала берём только последний отчёт каждого дня. Дата самого снимка
// может быть раньше записи (например, обновились только данные о заказах).
export async function ozonTransit(pool,project,from,to) {
  const table = project === 'melori' ? 'settings' : 'droprise_settings';
  const {rows} = await pool.query(`
    with latest as materialized (
      select distinct on ((created_at at time zone 'Europe/Moscow')::date)
        new_value->'value' as v
      from app_private.audit
      where table_name=$1 and row_key='ozSum'
        and created_at >= $2::date at time zone 'Europe/Moscow'
        and created_at < ($3::date+1) at time zone 'Europe/Moscow'
      order by (created_at at time zone 'Europe/Moscow')::date, id desc
    )
    select v->>'stockSnapshotAt' as at_time, v->'stockCoverage' as coverage,
      v#>'{way,to,codes}' as outgoing, v#>'{way,from,codes}' as incoming
    from latest`, [table,from,to]);
  const days = {};
  for (const {at_time,coverage,outgoing,incoming} of rows) {
    if (!Number.isFinite(Date.parse(at_time))) continue;
    const day = historyDay(new Date(at_time));
    if (day < from || day > to || days[day]?.at >= at_time) continue;
    days[day] = {at:at_time,to:coverage?.to ? outgoing : null,from:coverage?.from ? incoming : null};
  }
  return days;
}
