import { BLOGGER_TOKEN, sendBloggerMessage } from "../_shared/blogger-bot.ts";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

const secret = Deno.env.get("TG_BLOGGER_WEBHOOK_SECRET") || "";
const origin = Deno.env.get("APP_ORIGIN") || "https://allplugs.ru";

Deno.serve(async request => {
  if (request.method !== "POST") return Response.json({ error:"Метод недоступен" }, { status:405 });
  const signature = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!secret || !signature || Buffer.byteLength(signature) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(secret))) {
    return Response.json({ error:"Нет доступа" }, { status:401 });
  }
  if (!BLOGGER_TOKEN) return Response.json({ error:"Бот интеграций не настроен" }, { status:503 });
  let update;
  try { update = await request.json(); } catch { return Response.json({ error:"Некорректный запрос" }, { status:400 }); }
  const message = update?.message;
  const chat = message?.chat;
  if (chat?.type !== "private" || !Number.isSafeInteger(chat.id) || chat.id !== message.from?.id ||
      typeof message.text !== "string" || !/^\/(?:start|blogger)(?:@\w+)?(?:\s|$)/i.test(message.text.trim())) {
    return Response.json({ ok:true });
  }
  try {
    await sendBloggerMessage({
      chat_id:chat.id,
      text:"Добавьте интеграцию с блогером в РНП Мелори.",
      reply_markup:{inline_keyboard:[[{text:"Новая интеграция",web_app:{url:origin + "/?miniapp=blogger&bot=integrations"}}]]},
    });
    return Response.json({ ok:true });
  } catch {
    return Response.json({ error:"Не удалось открыть форму" }, { status:502 });
  }
});
