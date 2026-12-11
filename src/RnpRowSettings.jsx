import { useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { moveRnpMetricGroup } from "./lib/rnpRowSettings";

const iconButton = "flex h-6 w-5 shrink-0 items-center justify-center rounded-md text-[#636877] hover:bg-[#EDF0F4] disabled:opacity-30";
const checkbox = "h-3.5 w-3.5 shrink-0 accent-[#1E2023]";
const selectItem = (values, id, checked) => checked
  ? [...new Set([...values, id])]
  : values.filter(value => value !== id);

export default function RnpRowSettings({ marketplace, groups, settings, onChange, onChangeDefault,
  showFund, onToggleFund, redemptionWindow, onWindowChange }) {
  const [detailGroup, setDetailGroup] = useState(null);
  const visible = new Set(settings.visible);
  const hiddenGroups = new Set(settings.hiddenGroups);

  return (
    <div className="mt-1 border-t border-[#E0E3EA]">
      <div className="px-1 py-1">
        <div className="flex items-center gap-2 px-0.5 pb-1 text-[11px] font-semibold text-[#636877]">
          <span className="min-w-0 flex-1">Группа</span><span className="text-center">Раскрывать</span>
          <span className="w-10 text-center">Порядок</span>
        </div>
        {groups.map((group,index) => {
          const visibleCount = group.tasks.filter(task => visible.has(task.id)).length;
          const active = !hiddenGroups.has(group.id) && visibleCount > 0;
          const grouped = group.tasks.length > 1;
          const detailsOpen = detailGroup === group.id;
          return <section key={group.id} className="border-t border-[#E0E3EA]">
            <div className="flex min-h-9 items-center gap-1">
              <button type="button" className={iconButton + " !w-5" + (grouped ? "" : " invisible")} disabled={!grouped}
                aria-label={"Строки группы «"+group.label+"»"} aria-expanded={detailsOpen}
                onClick={() => setDetailGroup(current => current === group.id ? null : group.id)}>
                {detailsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold">
                <input className={checkbox} type="checkbox" checked={active}
                  aria-label={(grouped ? "Показывать группу " : "Показывать строку ")+group.label}
                  onChange={event => {
                    const checked = event.target.checked;
                    onChange(previous => grouped ? {...previous,
                      hiddenGroups:selectItem(previous.hiddenGroups,group.id,!checked),
                      visible:checked && !visibleCount ? selectItem(previous.visible,group.tasks[0].id,true) : previous.visible,
                    } : {...previous,visible:selectItem(previous.visible,group.tasks[0].id,checked)});
                  }} />
                <span className="break-words">{group.label}</span>
              </label>
              <div className="flex w-[46px] shrink-0 justify-center">
                {grouped && <input className={checkbox} type="checkbox" checked={settings.expanded.includes(group.id)}
                  aria-label={"Раскрывать «"+group.label+"» по умолчанию"}
                  onChange={event => onChangeDefault(group.id,event.target.checked)} />}
              </div>
              <div className="flex shrink-0">
                {[-1,1].map(step => <button key={step} type="button" className={iconButton}
                  aria-label={(step < 0 ? "Поднять " : "Опустить ")+group.label}
                  disabled={index+step < 0 || index+step >= groups.length}
                  onClick={() => onChange(previous => ({...previous,order:moveRnpMetricGroup(groups,group.id,step)}))}>
                  {step < 0 ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>)}
              </div>
            </div>
            {grouped && detailsOpen && <div className="space-y-0.5 pb-2 pl-7">
              {group.tasks.map(task => <label key={task.id} className="flex min-h-6 items-center gap-2 text-xs">
                <input type="checkbox" className={checkbox} checked={visible.has(task.id)} aria-label={"Показывать строку "+task.label}
                  onChange={event => {
                    const checked = event.target.checked;
                    onChange(previous => ({...previous,visible:selectItem(previous.visible,task.id,checked),
                      hiddenGroups:checked ? selectItem(previous.hiddenGroups,group.id,false) : previous.hiddenGroups}));
                  }} />
                {task.label}
              </label>)}
            </div>}
          </section>;
        })}
      </div>
      <footer className="space-y-2 border-t border-[#E0E3EA] px-2 py-1.5 text-xs text-[#636877]">
        {marketplace !== "ym" && <label className="flex items-center justify-between gap-2">
          Столбец «Фонд» <input type="checkbox" className={checkbox} checked={showFund} onChange={onToggleFund} />
        </label>}
        <label className="flex items-center justify-between gap-2">
          Прогноз выкупа
          <select aria-label="Период прогноза выкупа" value={redemptionWindow} onChange={event => onWindowChange(Number(event.target.value))}
            className="rounded-md border-0 bg-[#EDF0F4] px-2 py-1"><option value={7}>7 дней</option><option value={28}>28 дней</option></select>
        </label>
      </footer>
    </div>
  );
}
