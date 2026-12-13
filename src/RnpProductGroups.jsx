import {ArrowDown, ArrowUp, ChevronDown, PanelRightClose} from 'lucide-react';

const sorts = [
  {id: 'stock', label: 'Общий остаток', hint: 'Общий остаток по убыванию', Icon: ArrowDown},
  {id: 'roi', label: 'ROI прогноз', hint: 'Прогноз ROI по возрастанию', Icon: ArrowUp},
];
const section = 'border-t border-[#E2E5EB] px-3 py-2.5';
const heading = 'mb-1.5 text-[11px] font-semibold uppercase text-[#636877]';

export default function RnpProductGroups({groups, filters, selected, sort, onSort, marketplace, date, onSelect, onClose}) {
  return <aside id="rnp-product-groups" aria-label="Группы товаров" className="rnp-groups-panel flex min-w-0 flex-col overflow-hidden rounded-2xl border border-transparent bg-white text-[#1E2023]">
    <header className="flex shrink-0 items-start justify-between gap-2 px-3 py-3">
      <div>
        <h2 className="text-sm font-semibold">Группы товаров</h2>
        <p className="mt-0.5 text-[11px] text-[#636877]">{marketplace} · по состоянию на {date}</p>
      </div>
      <button type="button" title="Свернуть группы" aria-label="Свернуть группы" onClick={onClose} className="grid h-[28.8px] w-8 shrink-0 place-items-center rounded-lg bg-[#EDF0F4] text-[#636877] hover:bg-[#E0E3EA]"><PanelRightClose size={16}/></button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-label="Фильтры товаров" className={section}>
        <h3 className={heading}>Фильтры</h3>
        <div className="grid gap-1">
          {filters.map(({label, value, allValue, options, onChange, hint}) => (
            <label key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 text-xs font-semibold">
              {label}
              <span className="relative min-w-0 text-[#636877]">
                <select value={value} onChange={event => onChange(event.target.value)} title={hint}
                  className={'h-[28.8px] w-full cursor-pointer appearance-none truncate rounded-lg px-2 pr-6 text-xs font-semibold ' + (value === allValue ? 'bg-[#F4F5F7]' : 'bg-[#EDF0F4] text-[#1E2023]')}>
                  <option value={allValue}>Все</option>
                  {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <ChevronDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"/>
              </span>
            </label>
          ))}
        </div>
      </section>
      <section aria-label="Быстрая сортировка" className={section}>
        <h3 className={heading}>Сортировка</h3>
        <div className="grid grid-cols-2 rounded-[10px] bg-[#F4F5F7]">
          {sorts.map(({id, label, hint, Icon}) => (
            <button type="button" key={id} onClick={() => onSort(sort === id ? null : id)}
              aria-pressed={sort === id} aria-label={hint} title={sort === id ? 'Сбросить сортировку' : hint}
              className={'flex min-h-[32px] min-w-0 items-center justify-center gap-1 rounded-[10px] px-1 text-xs font-semibold ' +
                (sort === id ? 'bg-[#1E2023] text-white' : 'text-[#636877] hover:bg-[#E9EDF2]')}>
              <Icon size={15} aria-hidden="true" className="shrink-0"/>{label}
            </button>
          ))}
        </div>
      </section>
      <section aria-label="Быстрые фильтры" className={section}>
        <h3 className={heading}>Быстрые фильтры</h3>
        <div className="grid gap-0.5">
          {groups.map(group => {
            const active = selected === group.id;
            return <button key={group.id} type="button" aria-pressed={active} onClick={() => onSelect(group.id)}
              className={'grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-0.5 rounded-lg px-2 py-1.5 text-left ' +
                (active ? 'bg-[#EDF0F4]' : 'hover:bg-[#F6F7F9]')}>
              <span className="break-words text-xs font-semibold">{group.label}</span>
              <span className="min-w-[20px] rounded bg-[#F4F5F7] px-1 py-0.5 text-center text-[11px] tabular-nums text-[#636877]"
                aria-label={group.unavailable || group.unknown ? `В группе ${group.ids.length}. Без данных ${group.unknown || 0}` : `В группе ${group.ids.length}`}>
                {!group.ids.length && (group.unavailable || group.unknown) ? '—' : group.ids.length}
              </span>
              {group.id !== 'all' && <span className="col-span-2 text-[11px] leading-snug text-[#636877]">{group.unavailable || group.rule}</span>}
            </button>;
          })}
        </div>
      </section>
    </div>
  </aside>;
}
