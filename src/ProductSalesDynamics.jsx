import {useEffect, useState} from 'react';
import {Maximize2} from 'lucide-react';
import {salesPeriods} from './lib/productSalesHistory';

const asDate = day => new Date(day + 'T00:00:00Z');
const dateFormat = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', timeZone:'UTC'});
const shortMonth = new Intl.DateTimeFormat('ru-RU', {month:'short', timeZone:'UTC'});
const longMonth = new Intl.DateTimeFormat('ru-RU', {month:'long', timeZone:'UTC'});
const rateFormat = new Intl.NumberFormat('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2});
const countFormat = new Intl.NumberFormat('ru-RU');
const dayRange = (from, to) => from === to ? dateFormat.format(asDate(from))
  : from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) + '–' + dateFormat.format(asDate(to))
    : dateFormat.format(asDate(from)) + ' — ' + dateFormat.format(asDate(to));
const fullRange = (from, to) => from.slice(0, 4) === to.slice(0, 4)
  ? dayRange(from, to) + ' ' + to.slice(0, 4)
  : dateFormat.format(asDate(from)) + ' ' + from.slice(0, 4) + ' — ' + dateFormat.format(asDate(to)) + ' ' + to.slice(0, 4);
const rateLabel = value => value == null ? '—' : rateFormat.format(value);
const periodLabel = (row, unit) => unit === 'month'
  ? longMonth.format(asDate(row.from)).replace(/^./u, letter => letter.toLocaleUpperCase('ru'))
  : dayRange(row.from, row.to);
const coverageLabel = row => countFormat.format(row.covered) + ' из ' + row.days + ' дн.';
const detailLabel = (row, unit) => periodLabel(row, unit) + (row.covered
  ? ' · ' + countFormat.format(row.units) + ' шт. · ' + coverageLabel(row)
  : ' · нет данных');
const barHeight = (row, max) => Math.max(row.average ? 2 : 1, (row.average / max) * 100) + '%';
const partialFill = {backgroundImage:'repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 5px)'};
const latestSalePeriod = periods => periods.findLast(row => row.average != null && !row.partial)
  || periods.findLast(row => row.average != null);

export function useProductSalesHistory(project, code, enabled) {
  const [request, setRequest] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled || !code) return;
    const controller = new AbortController();
    const params = new URLSearchParams({project, code});
    fetch('/api/product-sales-history?' + params, {credentials:'same-origin', signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error('Не удалось загрузить продажи');
        const history = await response.json();
        if (!controller.signal.aborted) setRequest({project, code, retry, history});
      })
      .catch(() => {
        if (!controller.signal.aborted) setRequest({project, code, retry, error:true});
      });
    return () => controller.abort();
  }, [project, code, enabled, retry]);
  const current = request && request.project === project && request.code === code && request.retry === retry ? request : null;
  return {
    history:current?.history,
    status:!code ? 'missing-code' : current?.error ? 'error' : current?.history ? 'ready' : 'loading',
    reload:() => setRetry(value => value + 1),
  };
}

function SalesBar({row, max, selected}) {
  if (row.average == null) return <span aria-hidden="true" className="text-[11px] leading-none text-[#959DAD]">—</span>;
  const tone = selected ? ' bg-emerald-500 text-emerald-600' : ' bg-emerald-200 text-emerald-500';
  return <span aria-hidden="true" className={'w-3/4 max-w-10 rounded-t-[4px]' + (row.partial ? ' bg-emerald-50 text-emerald-500' : tone)}
    style={{height:barHeight(row,max), ...(row.partial ? partialFill : {})}} />;
}

export function ProductSalesDynamicsPreview({buttonRef, sales, onOpen}) {
  const periods = sales.history ? salesPeriods(sales.history, 3, 'month') : [];
  const latest = latestSalePeriod(periods);
  const max = Math.max(1, ...periods.map(row => row.average ?? 0));
  const emptyLabel = {loading:'Загружаем продажи…', error:'Ошибка загрузки', 'missing-code':'Укажите код товара', ready:'Нет данных о продажах'}[sales.status];
  return <button ref={buttonRef} type="button" aria-label="Открыть динамику продаж" onClick={onOpen}
    className="group relative flex h-full flex-col rounded-2xl border border-neutral-200 bg-white p-4 text-left transition hover:border-emerald-300 hover:shadow-sm">
    <Maximize2 size={13} aria-hidden="true" className="absolute right-3 top-3 text-[#959DAD] group-hover:text-[#636877]" />
    <div className="text-sm font-semibold uppercase tracking-wide text-[#636877]">Динамика</div>
    <div className="mt-2 text-2xl font-bold tabular-nums text-[#1E2023]">
      {rateLabel(latest?.average)} {latest && <span className="text-xs font-medium text-[#636877]">шт. в день</span>}
    </div>
    <div className="text-[11px] text-[#636877]">{latest ? 'Ozon · ' + longMonth.format(asDate(latest.from)) + (latest.partial ? ' · ' + coverageLabel(latest) : '') : emptyLabel}</div>
    {periods.length > 0 && <div aria-hidden="true" className="mt-3 grid w-full grid-cols-3 gap-1">
      {periods.map(row => <div key={row.from} className="flex flex-col items-center gap-1">
        <div className="flex h-7 w-full items-end justify-center"><SalesBar row={row} max={max} selected={row === latest} /></div>
        <span className="text-[11px] text-[#636877]">{shortMonth.format(asDate(row.from))}</span>
      </div>)}
    </div>}
  </button>;
}

function SegmentButtons({label, options, value, onChange}) {
  return <div role="group" aria-label={label} className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg bg-[#EDF0F4] p-0.5">
    {options.map(([id,text]) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}
      className={'min-h-8 rounded-md px-2.5 text-xs font-semibold ' + (id === value ? 'bg-white text-[#1E2023] shadow-sm' : 'text-[#636877] hover:bg-white/60')}>{text}</button>)}
  </div>;
}

function SalesChart({periods, active, unit, onSelect}) {
  const max = Math.max(2, Math.ceil(Math.max(0, ...periods.map(row => row.average ?? 0)) / 2) * 2);
  const ticks = new Map();
  for (const row of periods) {
    const label = shortMonth.format(asDate(row.middle));
    ticks.set(label, (ticks.get(label) || 0) + 1);
  }
  const gridTemplateColumns = 'repeat(' + periods.length + ', minmax(0, 1fr))';
  return <>
    <div className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-1.5">
      <div aria-hidden="true" className="flex h-28 -translate-y-2 flex-col justify-between text-right text-[11px] tabular-nums text-[#636877]">
        <span>{max}</span><span>{max / 2}</span><span>0</span>
      </div>
      <div className="min-w-0">
        <div role="group" aria-label="Среднесуточные продажи" className="relative grid h-28 border-y border-[#E0E3EA]" style={{gridTemplateColumns}}>
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-[#E0E3EA]" />
          {periods.map(row => <button key={row.from} type="button" aria-pressed={row === active}
            aria-label={detailLabel(row, unit) + (row.average == null ? '' : ' · ' + rateLabel(row.average) + ' шт. в день')} title={detailLabel(row, unit)}
            onClick={() => onSelect(row.middle)} className="relative flex min-w-0 items-end justify-center focus-visible:z-10">
            {row.average != null && (unit === 'month' || periods.length <= 10) && <span aria-hidden="true"
              className={'pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] tabular-nums ' + (unit === 'week' ? 'hidden sm:inline' : '')}
              style={{bottom:'calc(' + barHeight(row, max) + ' + 2px)'}}>{rateLabel(row.average)}</span>}
            <SalesBar row={row} max={max} selected={row === active} />
          </button>)}
        </div>
        <div aria-hidden="true" className="mt-1 grid text-center text-[11px] text-[#636877]" style={{gridTemplateColumns}}>
          {[...ticks].map(([label, count]) => <span key={label} style={{gridColumn:'span ' + count}}>{label}</span>)}
        </div>
      </div>
    </div>
    <label className="mt-3 flex items-center gap-2 text-xs text-[#636877] sm:hidden">
      Период <select value={active.middle} onChange={event => onSelect(event.target.value)} aria-label="Период на графике"
        className="min-h-9 min-w-0 flex-1 truncate rounded-lg border border-neutral-200 bg-white px-2 text-base text-[#1E2023]">
        {periods.map(row => <option key={row.from} value={row.middle}>{periodLabel(row, unit)}</option>)}
      </select>
    </label>
  </>;
}

export function ProductSalesDynamicsDetails({sales}) {
  const [unit, setUnit] = useState('month');
  const [range, setRange] = useState(3);
  const [selected, setSelected] = useState(null);
  if (sales.status !== 'ready') {
    return <div className="py-6 text-sm text-[#636877]" role="status">
      {sales.status === 'loading' ? 'Загружаем продажи Ozon…' : sales.status === 'missing-code' ? 'Укажите код товара в карточке.' : <>
        Не удалось загрузить продажи Ozon. <button type="button" onClick={sales.reload} className="ml-1 rounded-lg border border-neutral-200 px-2 py-1 text-[#1E2023]">Повторить</button>
      </>}
    </div>;
  }
  const periods = salesPeriods(sales.history, range, unit);
  const active = (selected && periods.find(row => row.from <= selected && row.to >= selected))
    || latestSalePeriod(periods)
    || periods.at(-1);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-[#636877]">Ozon · {fullRange(periods[0].from, periods.at(-1).to)}</p>
      <SegmentButtons label="Диапазон графика" options={[[2,'2 мес.'],[3,'3 мес.'],[6,'6 мес.']]} value={range} onChange={setRange} />
    </div>
    <SegmentButtons label="Группировка продаж" options={[[ 'week','По неделям'],['month','По месяцам']]} value={unit}
      onChange={value => { setSelected(active.middle); setUnit(value); }} />
    <div aria-live="polite">
      <div className="text-2xl font-bold tabular-nums text-[#1E2023]">{rateLabel(active.average)} <span className="text-xs font-medium text-[#636877]">шт. в день</span></div>
      <p className="text-xs text-[#636877]">{detailLabel(active, unit)}</p>
    </div>
    <div className="pt-2">
      <SalesChart periods={periods} active={active} unit={unit} onSelect={setSelected} />
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#636877]">
      {periods.some(row => row.partial && row.covered > 0) && <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="h-2.5 w-3 rounded-sm bg-emerald-50 text-emerald-500" style={partialFill} />Неполный период
      </span>}
      {periods.some(row => !row.covered) && <span>— Нет данных</span>}
    </div>
  </div>;
}
