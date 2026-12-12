import {useState} from 'react';
import {ArrowDown, ArrowUp, ChevronDown, CircleHelp, Layers, ListFilter, Megaphone, PanelRightClose, Plus, ShoppingBag, Star, Tag, Warehouse} from 'lucide-react';
import {RNP_GROUP_METRICS, validCustomGroup} from './lib/rnpGroups';

const icons = {all: Layers, abc: Star, cover: Warehouse,
  price: Tag, ads: Megaphone, orders: ShoppingBag, missing: CircleHelp, custom: ListFilter};
const defaultRule = {name: '', metric: 'roi', operator: 'lt', limit: 25};
const sorts = [
  {id: 'stock', label: 'Общий остаток', hint: 'Общий остаток по убыванию', Icon: ArrowDown},
  {id: 'roi', label: 'ROI прогноз', hint: 'Прогноз ROI по возрастанию', Icon: ArrowUp},
];
const field = 'mt-1 h-8 w-full min-w-0 rounded-lg border border-neutral-200 bg-white px-2 text-xs text-[#1E2023]';

export default function RnpProductGroups({groups, filters, selected, sort, onSort, marketplace, date, custom, onSelect, onClose, onSave}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(defaultRule);
  const patch = (key, value) => setDraft(previous => ({...previous, [key]: value}));
  const submit = event => {
    event.preventDefault();
    const rule = {...draft, name: draft.name.trim(), limit: Number(draft.limit)};
    if (draft.limit !== '' && validCustomGroup(rule)) {
      onSave(rule);
      setEditing(false);
    }
  };
  return <aside id="rnp-product-groups" aria-label="Группы товаров" className="rnp-groups-panel flex min-w-0 flex-col overflow-hidden rounded-2xl border border-transparent bg-white text-[#1E2023]">
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E0E3EA] px-4 py-3">
      <h2 className="text-sm font-semibold">Группы товаров</h2>
      <button type="button" title="Свернуть группы" aria-label="Свернуть группы" onClick={onClose} className="grid h-[28.8px] w-8 place-items-center rounded-lg bg-[#EDF0F4] text-[#636877] hover:bg-[#E0E3EA]"><PanelRightClose size={16}/></button>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
      <p className="px-2 pb-2 text-xs text-[#636877]">{marketplace} · по состоянию на {date}</p>
      <div role="group" aria-label="Фильтры товаров" className="mb-2 grid gap-1.5 border-b border-[#E0E3EA] px-2 pb-3">
        {filters.map(({label, value, allValue, options, onChange, hint}) => (
          <label key={label} className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-1 text-[11px] font-semibold text-[#636877]">
            {label}
            <span className="relative min-w-0">
              <select value={value} onChange={event => onChange(event.target.value)} title={hint}
                className={'h-[28.8px] w-full cursor-pointer appearance-none truncate rounded-lg border px-2 pr-6 text-xs font-semibold ' + (value === allValue ? 'border-neutral-200 bg-white' : 'border-[#CBCFD8] bg-[#EDF0F4] text-[#1E2023]')}>
                <option value={allValue}>Все</option>
                {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <ChevronDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"/>
            </span>
          </label>
        ))}
      </div>
      <div role="group" aria-label="Быстрая сортировка" className="mb-2.5">
        <h3 className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#636877]">Сортировка</h3>
        <div className="flex rounded-[10px] bg-[#F6F7F9]">
          {sorts.map(({id, label, hint, Icon}) => (
            <button type="button" key={id} onClick={() => onSort(sort === id ? null : id)}
              aria-pressed={sort === id} aria-label={hint} title={sort === id ? 'Сбросить сортировку' : hint}
              className={'flex min-h-[34px] flex-auto items-center justify-center gap-1 rounded-[10px] px-1 text-xs font-semibold ' +
                (sort === id ? 'bg-[#1E2023] text-white' : 'text-[#636877] hover:bg-[#E9EDF2]')}>
              <Icon size={15} aria-hidden="true" className="shrink-0"/>{label}
            </button>
          ))}
        </div>
      </div>
      {groups.map(group => {
        const Icon = icons[group.icon];
        const active = selected === group.id;
        return <div key={group.id}>
          {group.section && <h3 className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-[#636877]">{group.section}</h3>}
          <button type="button" aria-pressed={active} onClick={() => onSelect(group.id)} className={'mb-0.5 flex w-full items-start gap-2 rounded-xl border px-2 py-2 text-left ' + (active ? 'border-[#E0E3EA] bg-[#EDF0F4]' : 'border-transparent hover:bg-[#F6F7F9]')}>
            <span className={'grid h-7 w-7 shrink-0 place-items-center rounded-lg ' + (active ? 'bg-[#1E2023] text-white' : 'bg-[#F4F5F7] text-[#636877]')}><Icon size={15} aria-hidden="true"/></span>
            <span className="min-w-0 flex-1"><span className="block break-words text-xs font-semibold">{group.label}</span><span className="mt-0.5 block text-[11px] leading-snug text-[#636877]">{group.unavailable || group.rule}</span></span>
            <span className="shrink-0 pt-0.5 text-xs tabular-nums text-[#636877]" aria-label={group.unavailable || group.unknown ? `В группе ${group.ids.length}. Без данных ${group.unknown || 0}` : `В группе ${group.ids.length}`}>{!group.ids.length && (group.unavailable || group.unknown) ? '—' : group.ids.length}</span>
          </button>
        </div>;
      })}
      {editing && <form onSubmit={submit} className="mt-3 space-y-2 text-[11px] text-[#636877]">
        <label className="block">Название<input required maxLength={40} autoFocus placeholder="Например, ROI ниже 15%" value={draft.name} onChange={event => patch('name', event.target.value)} className={field}/></label>
        <label className="block">Показатель<select value={draft.metric} onChange={event => patch('metric', event.target.value)} className={field}>{Object.entries(RNP_GROUP_METRICS).map(([id, metric]) => <option key={id} value={id}>{metric.label}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2">
          <label>Условие<select value={draft.operator} onChange={event => patch('operator', event.target.value)} className={field}><option value="lt">Меньше</option><option value="gt">Больше</option></select></label>
          <label>Значение<input required type="number" step="any" value={draft.limit} onChange={event => patch('limit', event.target.value)} className={field}/></label>
        </div>
        <button type="submit" disabled={!draft.name.trim()} className="h-8 w-full rounded-lg bg-[#1E2023] text-xs font-semibold text-white disabled:opacity-40">Применить группу</button>
      </form>}
    </div>
    <div className="shrink-0 border-t border-[#E0E3EA] p-2.5">
      <button type="button" aria-expanded={editing} onClick={() => {setDraft(custom || defaultRule); setEditing(!editing);}} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-200 text-xs font-semibold hover:bg-[#F6F7F9]"><Plus size={14}/>{custom ? 'Изменить свою группу' : 'Своя группа'}</button>
    </div>
  </aside>;
}
