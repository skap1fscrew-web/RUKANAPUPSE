import { useEffect, useRef, useState } from "react";

export function calculatorDraftKey(account, project, productId, marketplace) {
  const owner = account?.trim().toLowerCase();
  if (!owner || !productId) return undefined;
  return "allplugs.sharedCalculatorDraft:" + JSON.stringify([owner, project, productId, marketplace]);
}

function readDraft(storageKey) {
  const shared = readSaved(storageKey);
  if (!storageKey || shared) return shared ?? {values:{},sources:{}};
  const suffix = storageKey.slice("allplugs.sharedCalculatorDraft:".length);
  const card = readSaved("allplugs.calculatorDraft:" + suffix) ?? {values:{},sources:{}};
  const mini = readSaved("allplugs.rnpCalculatorDraft:" + suffix);
  if (!mini) return card;
  const values = {}, sources = {};
  for (const [field, value] of Object.entries(mini.values)) {
    if (card.values[field]?.trim() && (!value.trim() || (mini.sources[field] && !card.sources[field]))) continue;
    values[field] = value;
    if (mini.sources[field]) sources[field] = mini.sources[field];
  }
  return mergeDraft(card, values, sources);
}

function readSaved(storageKey) {
  try {
    const saved = storageKey && JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      // Черновики карточки до появления обновления из РНП хранились плоским объектом.
      const values = saved.values && typeof saved.values === "object" ? saved.values : saved;
      const sources = saved.sources && typeof saved.sources === "object" ? saved.sources : {};
      return {
        values: Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === "string")),
        sources,
      };
    }
  } catch {
    // Без доступа к хранилищу черновик доступен до закрытия калькулятора.
  }
  return null;
}

function mergeDraft(previous, values, sources) {
  const nextSources = { ...previous.sources };
  for (const field of Object.keys(values)) delete nextSources[field];
  return { values: { ...previous.values, ...values }, sources: { ...nextSources, ...sources } };
}

export function useCalculatorDraft(createDraft, storageKey) {
  const [saved] = useState(() => readDraft(storageKey));
  const edits = useRef(saved);
  const [draft, setDraft] = useState(() => ({ ...createDraft(), ...saved.values }));
  const [sources, setSources] = useState(saved.sources);

  useEffect(() => {
    if (!storageKey) return;
    function sync(event) {
      if ((event.key ?? event.detail) !== storageKey) return;
      const next = readDraft(storageKey);
      edits.current = next;
      setDraft(previous => ({ ...previous, ...next.values }));
      setSources(next.sources);
    }
    window.addEventListener("storage", sync);
    window.addEventListener("calculator-draft-changed", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("calculator-draft-changed", sync);
    };
  }, [storageKey]);

  function apply(values, origins = {}) {
    edits.current = mergeDraft(edits.current, values, origins);
    setDraft(previous => ({ ...previous, ...values }));
    setSources(edits.current.sources);
    if (!storageKey) return;
    try {
      const next = mergeDraft(readDraft(storageKey), values, origins);
      localStorage.setItem(storageKey, JSON.stringify(Object.keys(next.sources).length ? next : next.values));
      window.dispatchEvent(new CustomEvent("calculator-draft-changed", {detail: storageKey}));
    } catch {
      // Ручные значения остаются доступны в открытом калькуляторе.
    }
  }

  return {
    draft,
    sources,
    apply,
    edit: (field, value) => apply({ [field]: value }),
    savedValues: () => edits.current.values,
  };
}
