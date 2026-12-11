import { ApiError } from "./data.mjs";
import { historyDay } from "./history-policy.mjs";

export async function loadBloggerProductCost(db, productId, today = historyDay()) {
  const { rows: [item] } = await db.query(
    `select snapshot.day, snapshot.average
       from public.products product
       left join lateral (
         select s.key::text as day, s.value->'items'->(product.data->>'code')->'average' as average
           from public.settings s
          where s.key between 'inventoryCost:' and $2
            and s.key = 'inventoryCost:' || (s.value->>'day')
            and s.value->>'version' = '2'
            and (s.key < 'inventoryCost:2026-12-01' or s.value->'direct' = 'true'::jsonb)
            and case when jsonb_typeof(s.value->'items'->(product.data->>'code')->'average') = 'number'
                 then (s.value->'items'->(product.data->>'code')->>'average')::numeric >= 0 else false end
          order by s.key desc limit 1
       ) snapshot on true
      where product.id = $1 and coalesce(product.data->>'deletedAt', '') = ''`,
    [productId, "inventoryCost:" + today],
  );
  if (!item) throw new ApiError(404, "Товар больше недоступен");
  return item.average == null ? { value:null } : { value:Math.round(item.average * 100) / 100, day:item.day.slice(14) };
}
