const {
  APP_ORIGIN: origin,
  TG_BOT_TOKEN: existingToken,
  TG_BLOGGER_BOT_TOKEN: token,
  TG_BLOGGER_BOT_USERNAME: username,
  TG_BLOGGER_WEBHOOK_SECRET: secret,
  TG_BLOGGER_WEBHOOK_URL: webhookOverride,
  TG_BLOGGER_API_RELAY_URL: relay,
} = process.env;

async function telegram(method, body) {
  const endpoint = relay ? relay.replace(/\/$/, "") + "/" + method : `https://api.telegram.org/bot${token}/${method}`;
  const response = await fetch(endpoint, {
    method:"POST",
    headers:{"Content-Type":"application/json", ...(relay ? {"x-bot-token":token} : {})},
    body:JSON.stringify(body),
    signal:AbortSignal.timeout(10000),
    redirect:"error",
  });
  if (!response.ok) throw new Error(`Telegram: ${method} завершился с HTTP ${response.status}`);
  const data = await response.json();
  if (!data.ok) throw new Error(`Telegram: ${method} не выполнен`);
  return data.result;
}

try {
  if (!origin || new URL(origin).protocol !== "https:") throw new Error("Укажите APP_ORIGIN с HTTPS");
  if (!token || token === existingToken) throw new Error("Укажите токен отдельного бота интеграций");
  if (!username || !/^[a-z0-9_]+$/i.test(username)) throw new Error("Укажите TG_BLOGGER_BOT_USERNAME без @");
  if (!secret || !/^[a-z0-9_-]{1,256}$/i.test(secret)) throw new Error("Задайте TG_BLOGGER_WEBHOOK_SECRET");
  const webhook = new URL(webhookOverride || "/functions/v1/tg-blogger-webhook",origin);
  if (webhook.protocol !== "https:") throw new Error("Для обработчика Telegram нужен HTTPS");
  const me = await telegram("getMe",{});
  if (me.username?.toLowerCase() !== username.toLowerCase()) throw new Error("Имя бота не совпало с TG_BLOGGER_BOT_USERNAME");
  await telegram("setMyCommands",{commands:[
    {command:"start",description:"Открыть форму интеграции"},
    {command:"blogger",description:"Добавить интеграцию"},
  ]});
  await telegram("setWebhook",{url:webhook.href,secret_token:secret,allowed_updates:["message"]});
  const info = await telegram("getWebhookInfo",{});
  if (info.url !== webhook.href) throw new Error("Не удалось подтвердить адрес обработчика Telegram");
  console.log(`Бот @${me.username} подключён.`);
} catch (error) {
  console.error(error instanceof TypeError ? "Не удалось связаться с Telegram или проверить адрес" : error.message);
  process.exitCode = 1;
}
