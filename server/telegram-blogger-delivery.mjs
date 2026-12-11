import { randomUUID } from "node:crypto";
import { sameSecret } from "./auth.mjs";
import { ApiError } from "./data.mjs";

export async function telegramBloggerDelivery(pool, request, secret) {
  if (request.method !== "POST") throw new ApiError(405, "Метод недоступен");
  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"),secret)) throw new ApiError(401, "Нет доступа");
  let input;
  try { input = await request.json(); } catch { throw new ApiError(400, "Некорректный запрос"); }
  if (input?.action === "claim") {
    const lease = randomUUID();
    const { rows } = await pool.query(
      `with pending as (
         select id from public.telegram_blogger_requests
          where result ? 'delivery'
            and coalesce((result->'delivery'->>'attempt')::integer,0) < 5
            and coalesce((result->'delivery'->>'until')::timestamptz,'-infinity') <= now()
          order by created_at,id limit 8 for update skip locked
       )
       update public.telegram_blogger_requests log
          set result=jsonb_set(result,'{delivery}',result->'delivery'||jsonb_build_object(
            'lease',$1::text,'until',now()+interval '2 minutes','attempt',coalesce((result->'delivery'->>'attempt')::integer,0)+1))
         from pending where log.id=pending.id
       returning log.id,result->'delivery'->'chatId' as "chatId",
                 result->>'blogger' as blogger,result->>'code' as code,result->>'product' as product,result->>'date' as date`,
      [lease],
    );
    return { lease, messages:rows };
  }
  if (input?.action === "complete" && typeof input.id === "string" && typeof input.lease === "string" &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.id)) {
    await pool.query("update public.telegram_blogger_requests set result=result-'delivery' where id=$1 and result->'delivery'->>'lease'=$2",
      [input.id,input.lease]);
    return { ok:true };
  }
  throw new ApiError(400, "Некорректное действие");
}
