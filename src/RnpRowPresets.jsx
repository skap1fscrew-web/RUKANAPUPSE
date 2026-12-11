import { useState } from "react";
import { Star, X } from "lucide-react";
import { RNP_PRESET_NAME_LIMIT, rnpPresetMatches } from "./lib/rnpRowPresets";
import { uid } from "./lib/jobState";

const action = "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#636877] hover:bg-[#EDF0F4]";
const textAction = "rounded-md px-2 py-1 text-xs font-medium text-[#346491] hover:bg-[#EDF0F4]";

export default function RnpRowPresets({ presets, pinnedId, settings, updatePresets, onApply,
  allRowsShown, onShowAll, editing, onEdit, children }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  function update(change) {
    const persisted = updatePresets(change);
    if (!persisted) setMessage("Браузер не смог сохранить наборы.");
  }

  function save(event) {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    if (presets.some(preset => preset.name.toLocaleLowerCase("ru") === label.toLocaleLowerCase("ru"))) {
      setMessage("Набор с таким названием уже есть.");
      return;
    }
    const preset = { id: uid(), name: label, settings };
    setMessage("");
    update(previous => ({ ...previous, presets: [...previous.presets, preset] }));
    setName("");
    setAdding(false);
    if (editing) onEdit(false);
  }

  return (
    <div>
      {editing ? children : <>
        <button type="button" onClick={onShowAll} aria-pressed={allRowsShown}
          className="my-1 block w-full rounded-md px-2 py-1.5 text-left text-xs font-semibold hover:bg-[#EDF0F4] aria-pressed:bg-[#E6F0FB] aria-pressed:text-[#245888]">
          Все строки
        </button>
        <div className="border-t border-[#E0E3EA] pt-1">
          {presets.length === 0 && <p className="px-2 py-1.5 text-xs text-[#636877]">Нет сохранённых наборов</p>}
          <ul className="space-y-0.5">
            {presets.map(preset => {
              const selected = rnpPresetMatches(settings, preset.settings);
              const pinned = preset.id === pinnedId;
              const pinTitle = (pinned ? "Убрать из шапки: " : "Закрепить в шапке: ") + preset.name;
              const deleteTitle = "Удалить набор «" + preset.name + "»";
              return <li key={preset.id} className="flex items-center gap-0.5">
                <button type="button" className={"min-h-7 min-w-0 flex-1 truncate rounded-md px-2 py-1 text-left text-xs " + (selected ? "bg-[#E6F0FB] font-semibold text-[#245888]" : "text-[#1E2023] hover:bg-[#EDF0F4]")}
                  aria-pressed={selected} title={preset.name} onClick={() => onApply(preset.settings)}>{preset.name}</button>
                <button type="button" className={action + (pinned ? " bg-[#E6F0FB] !text-[#245888]" : "")}
                  aria-pressed={pinned} aria-label={pinTitle} title={pinTitle} onClick={() => {
                    setMessage("");
                    update(previous => ({
                      ...previous,
                      pinnedId: previous.pinnedId === preset.id ? null : preset.id,
                    }));
                  }}><Star size={14} fill={pinned ? "currentColor" : "none"} aria-hidden="true" /></button>
                <button type="button" className={action + " hover:bg-red-50 hover:text-red-700"}
                  aria-label={deleteTitle} title={deleteTitle} onClick={() => {
                    setMessage("");
                    update(previous => ({
                      presets: previous.presets.filter(item => item.id !== preset.id),
                      pinnedId: previous.pinnedId === preset.id ? null : previous.pinnedId,
                    }));
                  }}><X size={14} aria-hidden="true" /></button>
              </li>;
            })}
          </ul>
        </div>
      </>}
      <div className="mt-1 flex flex-wrap items-center gap-0.5 border-t border-[#E0E3EA] pt-1">
        <button type="button" className={textAction} onClick={() => onEdit(!editing)}>
          {editing ? "← Наборы" : "Настроить строки"}
        </button>
        <button type="button" className={textAction} aria-expanded={adding}
          onClick={() => { setMessage(""); setAdding(open => !open); }}>+ Сохранить набор</button>
      </div>
      {adding && <form className="mt-1 flex gap-1 px-1" onSubmit={save}>
        <input autoFocus aria-label="Название набора" className="w-full min-w-0 rounded-md border border-[#CBCFD8] px-1.5 text-xs"
          value={name} onChange={event => { setName(event.target.value); setMessage(""); }} maxLength={RNP_PRESET_NAME_LIMIT} required />
        <button className={textAction} type="submit">Сохранить</button>
      </form>}
      {message && <p className="px-2 pt-1 text-xs text-red-700" role="status">{message}</p>}
    </div>
  );
}
