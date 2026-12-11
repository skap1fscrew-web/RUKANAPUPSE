import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeRnpPresets } from "./rnpRowPresets";

const presetEvent = "allplugs:rnp-row-presets";

function loadPresets(key, marketplace) {
  try {
    return normalizeRnpPresets(JSON.parse(localStorage.getItem(key)), marketplace);
  } catch {
    return normalizeRnpPresets(null, marketplace);
  }
}

export function useRnpRowPresets(project, marketplace) {
  const key = `${project}:${marketplace}:rnp.rowPresets.v1`;
  const initial = useMemo(() => loadPresets(key, marketplace), [key, marketplace]);
  const [values, setValues] = useState({});
  const unsaved = useRef({});
  const data = values[key] ?? initial;

  useEffect(() => {
    const receive = (next) => {
      delete unsaved.current[key];
      setValues(previous => ({ ...previous, [key]: next }));
    };
    const storage = event => {
      if (event.key === key || event.key === null) receive(loadPresets(key, marketplace));
    };
    const local = event => {
      if (event.detail.key === key) receive(event.detail.data);
    };
    window.addEventListener("storage", storage);
    window.addEventListener(presetEvent, local);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener(presetEvent, local);
    };
  }, [key, marketplace]);

  function updatePresets(update) {
    const next = update(unsaved.current[key] ?? loadPresets(key, marketplace));
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      unsaved.current[key] = next;
      setValues(previous => ({ ...previous, [key]: next }));
      return false;
    }
    window.dispatchEvent(new CustomEvent(presetEvent, { detail: { key, data: next } }));
    return true;
  }

  return { ...data, updatePresets };
}
