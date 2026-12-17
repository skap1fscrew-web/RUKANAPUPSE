// Проверяем фактический файл входа, чтобы не перезагружать вкладку при сбое API.
export function watchRelease(scope = window) {
  const doc = scope.document;
  const entry = page => page.querySelector('script[type="module"][src]')?.getAttribute('src');
  const current = entry(doc);
  if (!current?.startsWith('/assets/')) return;
  let checking = false, lastInput = Date.now(), changed = false;
  const touch = () => { lastInput = Date.now(); };
  for (const event of ['pointerdown','keydown','input','wheel']) doc.addEventListener(event,touch,true);
  async function check() {
    if (checking || doc.hidden || !scope.navigator.onLine) return;
    checking = true;
    try {
      const response = await scope.fetch('/', {cache:'no-store',signal:AbortSignal.timeout(12000)});
      if (!response.ok || response.redirected) return;
      const next = entry(new DOMParser().parseFromString(await response.text(),'text/html'));
      if (!next?.startsWith('/assets/') || next === current) { changed = false; return; }
      // Два наблюдения защищают от краткого переключения во время отката.
      if (changed !== next) { changed = next; return; }
      if (doc.hidden || Date.now()-lastInput < 30000 ||
          doc.activeElement?.matches('input,textarea,select,[contenteditable]') ||
          doc.querySelector('dialog[open],[role="dialog"],[aria-modal="true"]')) return;
      if (scope.dispatchEvent(new Event('allplugs:before-update',{cancelable:true}))) scope.location.reload();
    } catch { /* Оставляем текущую рабочую версию до следующей проверки. */ }
    finally { checking = false; }
  }
  scope.setInterval(check,60000);
  doc.addEventListener('visibilitychange',check);
  scope.addEventListener('online',check);
  scope.addEventListener('pageshow',check);
}
