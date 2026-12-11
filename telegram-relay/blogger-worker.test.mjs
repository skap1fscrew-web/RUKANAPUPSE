import test from "node:test";
import assert from "node:assert/strict";
import { createBloggerWorker, deliverBloggerReceipts } from "./blogger-worker.mjs";

const env = {
  TG_BOT_TOKEN:"123:test-example",
  TG_WEBHOOK_SECRET:"dedicated-secret",
  BLOGGER_MINI_APP_URL:"https://allplugs.test/?miniapp=blogger&bot=integrations",
  BLOGGER_DELIVERY_URL:"https://allplugs.test/api/telegram-blogger-delivery",
};

test("Бот открывает форму из личного чата без запроса к серверу AllPlugs", async () => {
  const sent = [];
  const worker = createBloggerWorker(async (url,options) => {
    sent.push([url,JSON.parse(options.body)]);
    return Response.json({ok:true});
  });
  const call = (secret,type) => worker(new Request("https://worker.test/webhook", {
    method:"POST", headers:{"x-telegram-bot-api-secret-token":secret},
    body:JSON.stringify({message:{chat:{id:123,type},from:{id:123},text:"/start"}}),
  }),env);
  assert.equal((await call("wrong","private")).status,403);
  assert.equal((await call(env.TG_WEBHOOK_SECRET,"group")).status,200);
  assert.equal((await call(env.TG_WEBHOOK_SECRET,"private")).status,200);
  assert.equal(sent.length,1);
  assert.ok(sent[0][0].endsWith("/sendMessage"));
  assert.equal(sent[0][1].reply_markup.inline_keyboard[0][0].web_app.url,env.BLOGGER_MINI_APP_URL);
});

test("Шлюз отправляет подтверждение и закрывает запись очереди только после успеха Telegram", async () => {
  const actions = [];
  await deliverBloggerReceipts(env,async (url,options) => {
    const body = JSON.parse(options.body);
    if (url === env.BLOGGER_DELIVERY_URL) {
      assert.equal(options.headers["x-telegram-bot-api-secret-token"],env.TG_WEBHOOK_SECRET);
      actions.push(body);
      return Response.json(body.action === "claim" ? {
        lease:"lease",
        messages:[{id:"entry",chatId:123,blogger:"Лена",code:"06285",product:"Кардиган",date:"2026-12-11"}],
      } : {ok:true});
    }
    assert.ok(url.endsWith("/sendMessage"));
    assert.equal(body.chat_id,123);
    assert.ok(body.text.includes("06285 Кардиган"));
    actions.push("sent");
    return Response.json({ok:true});
  });
  assert.deepEqual(actions, [{action:"claim"},"sent",{action:"complete",id:"entry",lease:"lease"}]);
});
