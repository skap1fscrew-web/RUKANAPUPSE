import {secret} from './auth.mjs';

export function consentPage() {
  const nonce=secret();
  return new Response(`<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Подключение ChatGPT · AllPlugs</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#edf0f4;color:#1f2023;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100svh;padding:16px}
main{width:min(100%,480px);background:white;border-radius:20px;padding:clamp(20px,5vw,32px)}
header{display:flex;align-items:center;gap:9px;font-weight:700}
i{border-radius:8px;width:26px;height:26px;background:linear-gradient(120deg,#1f2023 40%,#edf0f4 41% 59%,#1f2023 60%)}
h1{font-size:22px;line-height:1.25;margin:24px 0 6px;letter-spacing:-.4px}
p{margin:8px 0;color:#60677a;overflow-wrap:anywhere}
section{margin:20px 0;padding:16px;background:#f4f5f7;border-radius:12px}
strong{display:block;color:#00775d;margin-top:8px;font-size:14px}
footer{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}
a,button{background:#f2f4f7;color:inherit;padding:12px 16px;border:0;border-radius:10px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;text-align:center}
button:last-child{flex:auto;background:#1f2023;color:white}button:disabled{opacity:.55}
[hidden]{display:none}
</style>
<main><header><i></i>AllPlugs</header>
<h1>Подключить AllPlugs к ChatGPT?</h1>
<p id="status" role="status">Проверяем доступ…</p>
<footer id="login" hidden><a href="/" target="_blank" rel="noopener noreferrer">Войти в AllPlugs</a><button id="retry">Я вошёл</button></footer>
<div id="details" hidden><section><b id="project"></b><strong id="until"></strong><p id="reports"></p></section>
<p>ChatGPT сможет получать данные по вашим запросам. Изменять данные в AllPlugs нельзя.</p>
<footer><button id="cancel">Отмена</button><button id="approve">Разрешить чтение</button></footer></div>
</main>
<script nonce="${nonce}">
const el=id=>document.getElementById(id);
const endpoint='/api/mcp/consent'+location.search;
const statusText=text=>el('status').textContent=text;
const failed=()=>statusText('Не удалось подключиться. Начните подключение заново в ChatGPT.');
async function load(){
  const response=await fetch(endpoint);
  if(response.status===401){
    statusText('Войдите в свою учётную запись в соседней вкладке. Затем вернитесь сюда и нажмите «Я вошёл».');
    el('login').hidden=false;
    return;
  }
  el('login').hidden=true;
  if(response.status===403){statusText('Для этой учётной записи нет доступа. Проверьте профиль AllPlugs.');return;}
  if(!response.ok)return failed();
  const data=await response.json();
  statusText(data.email);
  el('project').textContent=data.project+' · '+data.markets.join(', ');
  el('until').textContent='Только чтение до '+new Date(data.expires).toLocaleDateString('ru-RU',{dateStyle:'long',timeZone:'Europe/Moscow'});
  el('reports').textContent=data.sections.join(', ')+(data.profit?', включая финансовые показатели.':'.');
  el('details').hidden=false;
  async function decide(approve){
    el('approve').disabled=el('cancel').disabled=true;
    const r=await fetch(endpoint,{method:'POST',headers:{'X-CSRF-Token':data.csrf,'Content-Type':'application/json'},
      body:JSON.stringify({approve,version:data.version})});
    if(!r.ok)return failed();
    location.replace((await r.json()).redirect);
  }
  el('approve').onclick=()=>decide(true).catch(failed);
  el('cancel').onclick=()=>decide(false).catch(failed);
}
el('retry').onclick=()=>load().catch(failed);
load().catch(failed);
</script></html>`,{headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin',
    'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  }});
}
