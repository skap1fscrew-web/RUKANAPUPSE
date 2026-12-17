import { useEffect, useRef, useState } from 'react';
import { equalPurchaseValue, mergePurchaseBatches } from './purchaseBatchMerge.js';

export function usePurchaseBatches({ draftKey, read, save, enabled, onError }) {
  const [batches, show] = useState([]);
  const state = useRef({ base: [], local: [], initialized: false, saving: null, receivedWhileSaving: false });
  const current = state.current;
  const isDirty = () => !equalPurchaseValue(current.base, current.local);

  function rememberDraft() {
    try {
      if (isDirty()) sessionStorage.setItem(draftKey, JSON.stringify({ base: current.base, local: current.local }));
      else sessionStorage.removeItem(draftKey);
    } catch (error) {
      console.error('[Закупки] не удалось сохранить черновик вкладки', error);
    }
  }

  function receive(value) {
    if (!Array.isArray(value)) return;
    if (!current.initialized) return;
    if (current.saving || isDirty()) {
      current.receivedWhileSaving = true;
      return;
    }
    current.base = value;
    current.local = value;
    show(value);
  }

  function load(value) {
    current.initialized = true;
    current.base = value;
    current.local = value;
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey));
      if (Array.isArray(draft?.base) && Array.isArray(draft?.local)) {
        current.base = draft.base;
        current.local = draft.local;
      }
    } catch (error) {
      console.error('[Закупки] не удалось загрузить черновик вкладки', error);
    }
    show(current.local);
  }

  function edit(update) {
    const next = typeof update === 'function' ? update(current.local) : update;
    if (equalPurchaseValue(current.local, next)) return;
    current.local = next;
    rememberDraft();
    show(next);
  }

  function flush() {
    if (current.saving) return current.saving;
    if (!current.initialized || (!isDirty() && !current.receivedWhileSaving)) return Promise.resolve();

    const sync = async () => {
      while (isDirty() || current.receivedWhileSaving) {
        if (isDirty()) {
          const submitted = current.local;
          const saved = await save(current.base, submitted);
          const rebased = current.local === submitted
            ? saved
            : mergePurchaseBatches(submitted, current.local, saved);
          current.base = saved;
          current.local = rebased;
          rememberDraft();
          show(rebased);
        } else {
          current.receivedWhileSaving = false;
          let latest;
          try { latest = await read(); }
          catch (error) {
            current.receivedWhileSaving = true;
            throw error;
          }
          if (isDirty()) continue;
          current.base = latest;
          current.local = latest;
          show(latest);
        }
      }
    };
    current.saving = sync().finally(() => { current.saving = null; });
    return current.saving;
  }

  useEffect(() => {
    if (!isDirty() && !current.saving) return;
    const warn = event => {
      if (!isDirty() && !current.saving) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [batches]);

  useEffect(() => {
    if (!enabled || !current.initialized || (!isDirty() && !current.receivedWhileSaving)) return;
    let retry;
    let cancelled = false;
    const run = async () => {
      try { await flush(); }
      catch (error) {
        if (cancelled) return;
        onError(error);
        if (error.code !== 'PURCHASE_CONFLICT' && ![400, 401, 403, 413].includes(error.status)) {
          retry = setTimeout(run, 10000);
        }
      }
    };
    const timer = setTimeout(run, 600);
    const online = () => { clearTimeout(retry); void run(); };
    window.addEventListener('online', online);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(retry);
      window.removeEventListener('online', online);
    };
  }, [batches, enabled, read, save]);

  return { batches, edit, load, receive, flush };
}
