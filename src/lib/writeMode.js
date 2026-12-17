// До подтверждения сервером запись остаётся выключенной.
export function watchWriteMode(setMode, scope = window) {
  let stopped = false, retry, active;
  async function check() {
    if (stopped || active) return;
    scope.clearTimeout(retry);
    active = new AbortController();
    const timeout = scope.setTimeout(() => active.abort(), 12000);
    try {
      const response = await scope.fetch('/api/app-config', { cache: 'no-store', signal: active.signal });
      const config = response.ok && await response.json();
      if (typeof config.readOnly !== 'boolean') throw new Error('Неизвестный режим сервера');
      if (stopped) return;
      setMode(config.readOnly);
      if (config.readOnly) retry = scope.setTimeout(check, 30000);
      else scope.removeEventListener('online', check);
    } catch {
      if (!stopped) retry = scope.setTimeout(check, 5000);
    } finally {
      scope.clearTimeout(timeout);
      active = null;
    }
  }
  scope.addEventListener('online', check);
  void check();
  return () => {
    stopped = true;
    active?.abort();
    scope.clearTimeout(retry);
    scope.removeEventListener('online', check);
  };
}
