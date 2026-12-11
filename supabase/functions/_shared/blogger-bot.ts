const dedicatedToken = Deno.env.get("TG_BLOGGER_BOT_TOKEN") || "";
export const BLOGGER_TOKEN = dedicatedToken !== Deno.env.get("TG_BOT_TOKEN") ? dedicatedToken : "";

export async function sendBloggerMessage(body: Record<string, unknown>) {
  if (!BLOGGER_TOKEN) throw new Error("Бот интеграций не настроен");
  const relay = Deno.env.get("TG_BLOGGER_API_RELAY_URL")?.replace(/\/$/, "");
  const endpoint = relay ? relay + "/sendMessage" : `https://api.telegram.org/bot${BLOGGER_TOKEN}/sendMessage`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type":"application/json", ...(relay ? {"x-bot-token":BLOGGER_TOKEN} : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  if (!response.ok || !(await response.json()).ok) throw new Error("Telegram не принял сообщение");
}
