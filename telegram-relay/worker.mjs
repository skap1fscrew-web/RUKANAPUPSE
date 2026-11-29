const METHODS=new Set(['getMe','getWebhookInfo','setWebhook','deleteWebhook','setMyCommands','sendMessage','editMessageText','editMessageReplyMarkup','answerCallbackQuery']);
const same=(a,b)=>{
 if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
 let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
};
export function createRelay(fetcher=fetch){return async(request,env)=>{
 if(request.method!=='POST')return new Response('Method not allowed',{status:405});
 const url=new URL(request.url);
 if(url.pathname==='/webhook'){
  if(!env.TG_WEBHOOK_SECRET||!same(request.headers.get('x-telegram-bot-api-secret-token'),env.TG_WEBHOOK_SECRET))return new Response('Forbidden',{status:403});
  if(!env.APP_WEBHOOK_URL||!env.APP_WEBHOOK_URL.startsWith('https://'))return new Response('Webhook unavailable',{status:503});
  const body=await request.text();
  if(body.length>65536)return new Response('Payload too large',{status:413});
  const response=await fetcher(env.APP_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json','x-telegram-bot-api-secret-token':env.TG_WEBHOOK_SECRET},body,redirect:'manual'});
  return new Response(response.body,{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 }
 const match=url.pathname.match(/^\/([A-Za-z][A-Za-z0-9]*)$/);
 if(!match||!METHODS.has(match[1]))return new Response('Not found',{status:404});
 if(!env.TG_BOT_TOKEN||!same(request.headers.get('x-bot-token'),env.TG_BOT_TOKEN))return new Response('Forbidden',{status:403});
 if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return new Response('Unsupported media type',{status:415});
 const body=await request.text();
 if(body.length>65536)return new Response('Payload too large',{status:413});
 try{
  const data=JSON.parse(body);
  if(!data||typeof data!=='object'||Array.isArray(data))return new Response('Bad request',{status:400});
 }catch{return new Response('Bad request',{status:400});}
 const response=await fetcher(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${match[1]}`,{method:'POST',headers:{'Content-Type':'application/json'},body,redirect:'manual'});
 return new Response(response.body,{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
};}
export default {fetch:createRelay()};
