import { createRelay } from "./worker.mjs";

const json = (body, status = 200) => Response.json(body, { status });
const matchesSecret = (given, secret) => {
  if (!given || !secret || given.length !== secret.length) return false;
  let diff = 0;
  for (let index = 0; index < secret.length; index++) diff |= given.charCodeAt(index) ^ secret.charCodeAt(index);
  return diff === 0;
};
async function sendMessage(fetcher, env, body) {
  const response = await fetcher(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body),
    redirect:"manual",
    signal:AbortSignal.timeout(6000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const knownReasons = ["BUTTON_TYPE_INVALID", "BUTTON_URL_INVALID", "chat not found", "bot was blocked"];
    const reason = knownReasons.find(value => typeof result.description === "string" && result.description.includes(value));
    console.warn("blogger_telegram_send", response.status, reason || "unknown");
    throw new Error("Telegram не принял сообщение");
  }
}

export function createBloggerWorker(fetcher = fetch) {
  const relay = createRelay(fetcher);
  return async (request, env) => {
    if (new URL(request.url).pathname !== "/webhook") return relay(request, env);
    if (request.method !== "POST") return json({ error:"Метод недоступен" }, 405);
    if (!matchesSecret(request.headers.get("x-telegram-bot-api-secret-token"), env.TG_WEBHOOK_SECRET)) {
      return json({ error:"Нет доступа" }, 403);
    }
    let update;
    try { update = await request.json(); } catch { return json({ error:"Некорректный запрос" }, 400); }
    const message = update?.message;
    const chat = message?.chat;
    if (chat?.type !== "private" || !Number.isSafeInteger(chat.id) || chat.id !== message.from?.id ||
        typeof message.text !== "string" || !/^\/(?:start|blogger)(?:@\w+)?(?:\s|$)/i.test(message.text.trim())) {
      return json({ ok:true });
    }
    if (!env.TG_BOT_TOKEN || !env.BLOGGER_MINI_APP_URL?.startsWith("https://")) {
      return json({ error:"Форма недоступна" }, 503);
    }
    try {
      await sendMessage(fetcher,env,{
        chat_id:chat.id,
        text:"Добавьте интеграцию с блогером в РНП Мелори.",
        reply_markup:{inline_keyboard:[[{text:"Новая интеграция",web_app:{url:env.BLOGGER_MINI_APP_URL}}]]},
      });
      return json({ ok:true });
    } catch (error) {
      console.warn("blogger_welcome_retry", error?.name);
      return json({ error:"Не удалось открыть форму" }, 502);
    }
  };
}

export async function deliverBloggerReceipts(env, fetcher = fetch) {
  if (!env.TG_BOT_TOKEN || !env.TG_WEBHOOK_SECRET || !env.BLOGGER_DELIVERY_URL?.startsWith("https://")) return;
  const call = async body => {
    const response = await fetcher(env.BLOGGER_DELIVERY_URL,{
      method:"POST",
      headers:{"Content-Type":"application/json","x-telegram-bot-api-secret-token":env.TG_WEBHOOK_SECRET},
      body:JSON.stringify(body),
      redirect:"manual",
      signal:AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error("Очередь AllPlugs недоступна");
    return response.json();
  };
  const { lease, messages } = await call({action:"claim"});
  for (const {id,chatId,blogger,code,product,date} of messages) {
    try {
      await sendMessage(fetcher,env,{
        chat_id:chatId,
        text:`Запись добавлена в РНП Мелори.\n${blogger} · ${code || ""} ${product}\n${date.split("-").reverse().join(".")}`,
      });
      await call({action:"complete",id,lease});
    } catch { console.warn("blogger_receipt_retry"); }
  }
}

export default {
  fetch:createBloggerWorker(),
  scheduled(_event, env, context) {
    context.waitUntil(deliverBloggerReceipts(env).catch(() => console.warn("blogger_receipts_unavailable")));
  },
};
