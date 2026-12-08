import { useRef, useState } from "react";

function readEdits(storageKey) {
  if (!storageKey) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      return Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === "string"));
    }
  } catch {
    // В браузере без доступа к хранилищу работает обычный черновик в памяти.
  }
  return {};
}

export function useCalculatorDraft(createDraft, storageKey) {
  const [saved] = useState(() => readEdits(storageKey));
  const edits = useRef(saved);
  const [draft, setDraft] = useState(() => ({ ...createDraft(), ...saved }));

  function edit(field, value, updates = {}) {
    const next = { ...edits.current, [field]: value };
    edits.current = next;
    setDraft(previous => ({ ...previous, ...updates, [field]: value }));
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify({ ...readEdits(storageKey), [field]: value }));
      } catch {
        // Ручные значения остаются доступны в открытом калькуляторе.
      }
    }
  }

  return { draft, setDraft, edit, isEdited: field => Object.hasOwn(edits.current, field) };
}
