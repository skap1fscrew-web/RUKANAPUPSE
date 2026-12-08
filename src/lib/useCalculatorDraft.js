import { useRef, useState } from "react";

export function calculatorDraftKey(account, project, productId, marketplace, scope = "card") {
  const owner = account?.trim().toLowerCase();
  if (!owner || !productId) return undefined;
  const prefix = scope === "rnp" ? "allplugs.rnpCalculatorDraft:" : "allplugs.calculatorDraft:";
  return prefix + JSON.stringify([owner, project, productId, marketplace]);
}

function readDraft(storageKey) {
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
  return { values: {}, sources: {} };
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

  function apply(values, origins = {}) {
    edits.current = mergeDraft(edits.current, values, origins);
    setDraft(previous => ({ ...previous, ...values }));
    setSources(edits.current.sources);
    if (!storageKey) return;
    try {
      const next = mergeDraft(readDraft(storageKey), values, origins);
      localStorage.setItem(storageKey, JSON.stringify(Object.keys(next.sources).length ? next : next.values));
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
