import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronRight,X} from 'lucide-react';
import {taxRegimes} from '../server/tax-entities.mjs';

const compact = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0,signDisplay:'exceptZero'});
const exact = new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
const price = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const exactPrice = new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const percent = new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:2});
const roiPercent = new Intl.NumberFormat('ru-RU',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
const dateFormat = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'Europe/Moscow'});
const groups = {
  realization:'Реализация и возвраты',
  commission:'Комиссия Ozon',
  logistics:'Логистика',
  advertising:'Реклама',
  acquiring:'Эквайринг',
  compensation:'Товарные компенсации',
  other:'Другие услуги',
};

const empty = {days:{},codes:new Set(),error:false};
const zero = {amountCents:0,lines:{}};
const format = (formatter,cents) => formatter.format(cents / 100).replace('-','−');
const exactAmount = cents => format(exact,cents) + ' ₽';
const tone = cents => cents > 0 ? 'text-[#087A5A]' : cents < 0 ? 'text-[#AD4C42]' : 'text-[#636877]';
const waitingForAccruals = (item,report) => !!item?.reason || !item && (report.incomplete || report.preliminary || !!report.notices?.length);

export function useRnpAccruals(enabled,marketplace,project,from,to,showProfit) {
  const scope = enabled ? `${marketplace}:${project}:${from}:${to}:${showProfit}` : null;
  const [history,setHistory] = useState(null);
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    let timer;
    let revision = 0;
    const load = async () => {
      clearTimeout(timer);
      const current = ++revision;
      const active = () => !controller.signal.aborted && current === revision;
      try {
        const params = new URLSearchParams({project,from,to});
        if (showProfit) params.set('profit','1');
        const response = await fetch(`/api/${marketplace}-rnp-accruals?` + params,
          {credentials:'include',signal:controller.signal});
        if (!response.ok) throw new Error('ACCRUAL_HISTORY');
        const result = await response.json();
        if (active()) setHistory({scope,days:result.days || {},codes:new Set(result.codes || []),error:false});
      } catch {
        if (active()) setHistory(previous => previous?.scope === scope
          ? {...previous,error:true} : {...empty,scope,error:true});
      } finally {
        if (active()) timer = setTimeout(load,300000);
      }
    };
    void load();
    window.addEventListener('ozon-rnp-tax-saved',load);
    return () => {
      window.removeEventListener('ozon-rnp-tax-saved',load);
      controller.abort();
      clearTimeout(timer);
    };
  },[scope,marketplace,project,from,to,showProfit]);
  return history?.scope === scope ? history : empty;
}

export function rnpOzonAccrualItem(report,code) {
  const base = String(code ?? '').split('_')[0];
  if (!report || report.unavailable) return null;
  return Object.hasOwn(report.items,base) ? report.items[base] : null;
}

export function RnpOzonSalesPrice({item,report,error}) {
  const sales = item?.sales;
  const available = sales?.cents > 0 && sales.units > 0;
  const incompleteSales = report?.marketplace === 'wb' ? item?.salesIncomplete : report?.incomplete;
  const approximate = available && (report.preliminary || incompleteSales);
  const average = available ? sales.cents / sales.units / 100 : null;
  const title = available ? [
    `Продажи по начислениям: ${exactPrice.format(sales.cents / 100)} ₽ / ${sales.units.toLocaleString('ru-RU')} шт. = ${exactPrice.format(average)} ₽`,
    report.preliminary ? 'Данные на текущий момент' : '',
    incompleteSales ? 'Часть начислений дня требует уточнения' : '',
  ].filter(Boolean).join('. ') : report?.unavailable ||
    (sales ? 'Нет полной суммы продаж или количества проданных штук в начислениях' :
      report?.items && !report.incomplete ? 'За день нет подтверждённых продаж по начислениям' :
        error ? 'История начислений временно недоступна' : 'Нет подтверждённых данных о продажах за эту дату');
  return <span className="font-semibold text-[#636877]" data-uncertain={approximate || undefined} title={title}>
    {available ? price.format(average) : '—'}
  </span>;
}

export function RnpOzonProfit({item,report,error,showRoi=false}) {
  const profit = item?.profit;
  if (!Number.isSafeInteger(profit?.totalCents)) {
    const hint = profit?.unavailable || report?.unavailable ||
      (error ? 'История начислений временно недоступна' : 'Нет подтверждённых начислений по товару');
    return <span className="text-[#636877]" title={hint}>—</span>;
  }
  const {totalCents,taxCents,costCents,cost,units,roi,approximate} = profit;
  const rubles = cents => format(exactPrice,cents) + ' ₽';
  if (showRoi) {
    if (!Number.isFinite(roi)) {
      return <span className="text-[#636877]" title={units > 0 ? 'Себестоимость проданных товаров равна 0 ₽' : 'За день нет положительной себестоимости продаж'}>—</span>;
    }
    const value = roiPercent.format(roi).replace('-','−');
    return <span className="font-semibold" data-uncertain={approximate || undefined}
      title={`ROI ${value}. ЧП ${rubles(totalCents)} ÷ себестоимость проданных товаров ${rubles(costCents)} × 100%.${approximate ? ' Предварительный расчёт.' : ''}`}>
      {value}
    </span>;
  }
  const details = [
    'Начисления ' + rubles(item.amountCents),
    'Налоги ' + rubles(taxCents),
    'Себестоимость проданных товаров ' + rubles(costCents),
  ];
  if (cost) details.push(`${units} шт. · ${exactPrice.format(cost.unit)} ₽/шт. · себестоимость от ${dateFormat.format(new Date(cost.day+'T12:00:00Z'))}`);
  if (approximate) details.push('Предварительный расчёт');
  return <span className={'rnp-ozon-profit-value font-semibold ' + tone(totalCents)}
    data-uncertain={approximate || undefined} title={`ЧП ${rubles(totalCents)}. ${details.join('. ')}.`}>
    {format(price,totalCents) + ' ₽'}
  </span>;
}

export function RnpOzonAccrualCell({item,known,day,report,error,expanded,popupId,onOpen}) {
  const date = dateFormat.format(new Date(day + 'T12:00:00Z'));
  if (!item && !known) {
    return <span className="text-[#636877]" title={report?.unavailable ||
      (error ? 'История начислений временно недоступна' : 'Нет подтверждённых данных о начислениях за эту дату')}>—</span>;
  }
  const {amountCents} = item || zero;
  const pending = waitingForAccruals(item,report);
  const approximate = !pending && (report.incomplete || report.preliminary || item?.accrualsEstimated);
  const title = pending ? item?.reason || 'Подтверждённых начислений по товару пока нет' :
    exactAmount(amountCents) + (report.preliminary ? ' · данные на текущий момент' : '') +
      (report.incomplete || item?.accrualsEstimated ? ' · часть начислений дня требует уточнения' : '');
  return <button type="button" className={'rnp-ozon-accrual-trigger h-full min-h-[26px] w-full whitespace-nowrap px-0.5 text-[11px] font-semibold ' + tone(amountCents)}
    data-uncertain={approximate || undefined} title={title} aria-label={`Начисления за ${date}, ${title}`} aria-expanded={expanded}
    aria-haspopup="dialog" aria-controls={expanded ? popupId : undefined} onClick={event => onOpen(event.currentTarget)}>
    {pending ? '—' : format(compact,amountCents)}
  </button>;
}

const isTaxApproximate = report => report.preliminary || report.taxIncomplete || report.taxEstimated;

function taxStatus(item,report) {
  if(item?.reason) return item.reason;
  if (report.backfillIssue) return `Дозагрузка Ozon за день требует сверки (${report.backfillIssue}).`;
  const wb = report.marketplace === 'wb';
  if (!report.taxSettings) {
    const hint = 'Укажите режим и ставки за месяц в настройках «Налоговые ставки».';
    const sales = item?.salesWithCoinvestmentCents;
    return sales == null ? hint : `Продажи с учётом соинвеста ${exactPrice.format(sales/100)} ₽. ${hint}`;
  }
  if (!['usn-income','ausn-income'].includes(report.taxSettings.regime)) return 'Расчёт в РНП доступен для УСН и АУСН «Доходы».';
  if (wb && item?.incomplete) return 'Часть операций по товару требует сверки.';
  if (!wb && (item?.salesWithCoinvestmentCents === null || (item?.lines.realization && !item?.tax))) return 'В истории пока нет подтверждённой суммы продаж с соинвестом.';
  if (report.taxIncomplete) return 'Часть операций дня требует сверки.';
  if (!item?.tax) return 'За день нет подтверждённых продаж, возвратов или товарных компенсаций.';
  return '';
}

export function RnpOzonTaxCell({item,known,report,error,day,expanded,popupId,onOpen}) {
  if (!report || report.unavailable || (!item && !known)) {
    return <span className="text-[#636877]" title={report?.unavailable ||
      (error ? 'История начислений временно недоступна' : 'Нет подтверждённых данных о начислениях за эту дату')}>—</span>;
  }
  const tax = item?.tax;
  const detail = taxStatus(item,report);
  const date = dateFormat.format(new Date(day+'T12:00:00Z'));
  const approximate = !!tax && isTaxApproximate(report);
  const amount = tax ? format(price,tax.totalCents) + ' ₽' : '—';
  const hint = tax ? [exactPrice.format(tax.totalCents/100) + ' ₽',
    report.preliminary ? 'Данные на текущий момент' : '',detail].filter(Boolean).join(' · ') : detail;
  return <button type="button" className="rnp-ozon-accrual-trigger flex h-full min-h-[26px] w-full items-center justify-center whitespace-nowrap px-0.5 py-0.5 text-[11px] font-semibold leading-tight text-[#636877]"
    data-uncertain={approximate || undefined} title={hint} aria-label={`Налоги за ${date}, ${hint}`} aria-expanded={expanded}
    aria-haspopup="dialog" aria-controls={expanded ? popupId : undefined} onClick={event=>onOpen(event.currentTarget)}>
    {amount}
  </button>;
}

function AccrualLine({title,cents,className=''}) {
  return <div className={'flex min-w-0 items-baseline justify-between gap-3 ' + className}>
    <span className="min-w-0 break-words">{title}</span>
    <strong className={'shrink-0 whitespace-nowrap tabular-nums ' + tone(cents)}>{exactAmount(cents)}</strong>
  </div>;
}

function TaxBreakdown({item,report}) {
  const settings = report.taxSettings;
  const tax = item?.tax;
  const detail = taxStatus(item,report);
  return <>
    {settings && <p className="text-xs text-[#636877]">{taxRegimes[settings.regime]} · {settings.rate.toLocaleString('ru-RU')}% · НДС {settings.vatRate.toLocaleString('ru-RU')}%</p>}
    {tax && <dl className="space-y-1.5 text-xs">
      {[
        ['Реализация за вычетом возвратов',tax.realizationCents],
        ...(['wb','ym'].includes(report.marketplace) ? [] : [['Продажи с учётом соинвеста',tax.salesCents]]),
        ...(tax.compensationCents ? [['Товарные компенсации',tax.compensationCents]] : []),
        ['Исходящий НДС',tax.vatCents],
        ['База налога',tax.baseCents],
        ['Налог по режиму',tax.incomeTaxCents],
        ['Итого',tax.totalCents],
        ['Доля от реализации',null],
      ].map(([label,cents])=><div key={label} className={'flex justify-between gap-3 ' + (label === 'Итого' ? 'border-t border-[#E0E3EA] pt-1.5 font-semibold' : '')}>
        <dt>{label}</dt>
        <dd className="shrink-0 tabular-nums" data-uncertain={label === 'Итого' && isTaxApproximate(report) || undefined}>{cents == null ? (tax.share == null ? '—' : percent.format(tax.share)) : exactPrice.format(cents/100) + ' ₽'}</dd>
      </div>)}
    </dl>}
    {detail && <p className="text-xs text-[#636877]">{detail}</p>}
    {tax && <p className="text-xs text-[#636877]">Оценка по товарным начислениям {report.marketplace === 'wb' ? 'WB на дату отчёта' : report.marketplace==='ym'?'ЯМ':'Ozon'}.</p>}
    {report.preliminary && <p className="text-xs text-[#636877]">{report.marketplace === 'wb' ? 'Дневной отчёт может обновляться.' : report.marketplace==='ym' ? 'ЯМ · продажи по дате доставки, услуги по дате оказания. Учтён буст продаж, общая реклама кабинета не распределена.' : 'Данные за текущий день могут измениться.'}</p>}
  </>;
}

export function RnpOzonAccrualPopover({id,anchor,product,day,report,item,onClose,showTax=false}) {
  const popup = useRef(null);
  const surface = useRef(null);
  const closeButton = useRef(null);
  const date = dateFormat.format(new Date(day + 'T12:00:00Z'));
  const pending = waitingForAccruals(item,report);
  const {amountCents,lines} = item || zero;

  useLayoutEffect(() => {
    const node = popup.current;
    const panel = surface.current;
    const place = () => {
      const zoom = node.currentCSSZoom || parseFloat(document.documentElement.style.zoom) || 1;
      const rect = anchor.getBoundingClientRect();
      const bounds = {width:window.innerWidth / zoom, height:window.innerHeight / zoom};
      const width = Math.min(392,bounds.width - 16);
      node.style.width = width + 'px';
      const center = (rect.left + rect.width / 2) / zoom;
      const left = Math.max(8,Math.min(center-width/2,bounds.width-width-8));
      const below = rect.bottom / zoom + 8;
      const above = rect.top / zoom - 8;
      const availableBelow = Math.max(0,bounds.height-below-8);
      const availableAbove = Math.max(0,above-8);
      const naturalHeight = panel.scrollHeight + 2;
      const showAbove = naturalHeight > availableBelow && availableAbove > availableBelow;
      const height = Math.min(naturalHeight,showAbove ? availableAbove : availableBelow);
      node.style.left = left + 'px';
      node.style.top = (showAbove ? above-height : below) + 'px';
      node.style.setProperty('--accrual-arrow-left',Math.max(14,Math.min(center-left-4,width-21)) + 'px');
      node.dataset.side = showAbove ? 'above' : 'below';
      panel.style.maxHeight = height + 'px';
    };
    place();
    closeButton.current?.focus({preventScroll:true});
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(panel.firstElementChild);
    window.addEventListener('resize',place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize',place);
    };
  },[anchor]);

  useEffect(() => {
    const outside = event => {
      if (!popup.current?.contains(event.target) && !anchor.contains(event.target)) onClose();
    };
    const scroll = event => {
      if (event.target instanceof Node && popup.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener('pointerdown',outside);
    window.addEventListener('scroll',scroll,true);
    return () => {
      document.removeEventListener('pointerdown',outside);
      window.removeEventListener('scroll',scroll,true);
    };
  },[anchor,onClose]);

  const close = () => {
    onClose();
    anchor.focus({preventScroll:true});
  };
  return createPortal(
    <div id={id} ref={popup} role="dialog" aria-labelledby={id+'-title'} className="rnp-ozon-accrual-popup fixed z-[115]"
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}>
      <div ref={surface} className="relative overflow-y-auto overscroll-contain rounded-xl border border-[#DCE1E8] bg-white shadow-lg">
        <div className="space-y-2.5 p-3 text-[#1E2023]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 id={id+'-title'} className="text-sm font-bold">{showTax ? 'Налоги' : 'Начисления'} за {date}</h3>
              <p className="mt-0.5 text-xs text-[#636877]">{product.code} · {report.marketplace === 'wb' ? 'WB' : report.marketplace==='ym'?'ЯМ':'Ozon'}</p>
            </div>
            <button type="button" ref={closeButton} aria-label={showTax ? 'Закрыть детализацию налогов' : 'Закрыть детализацию начислений'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#636877] hover:bg-[#EDF0F4]"
              onClick={close}><X size={15} aria-hidden="true" /></button>
          </div>
          {showTax ? <TaxBreakdown item={item} report={report} /> : <>
          <div className={'text-base font-extrabold tabular-nums ' + tone(amountCents)}
            data-uncertain={!pending && (report.incomplete || report.preliminary || item?.accrualsEstimated) || undefined}>{pending ? '—' : exactAmount(amountCents)}</div>
          {item?.reason && <p className="text-xs">{item.reason}</p>}
          {Object.keys(lines).length ? (
            <div className="divide-y divide-[#E0E3EA] overflow-hidden rounded-lg border border-[#E0E3EA] text-xs">
              {Object.entries(groups).map(([key,label]) => {
                const entries = Object.entries(lines[key] || {});
                if (!entries.length) return null;
                if (entries.length === 1) {
                  const [[title,cents]] = entries;
                  return <AccrualLine key={key} title={title} cents={cents} className="px-2.5 py-1.5" />;
                }
                const subtotal = entries.reduce((sum,[,cents]) => sum+cents,0);
                return <details key={key} className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-1 px-2.5 py-1.5 font-semibold hover:bg-neutral-50">
                    <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-[#636877] group-open:rotate-90" />
                    <span className="min-w-0 flex-1">{report.marketplace==="ym" && key==="commission"?"Комиссии ЯМ":label}</span>
                    <strong className={'shrink-0 whitespace-nowrap tabular-nums ' + tone(subtotal)}>{exactAmount(subtotal)}</strong>
                  </summary>
                  {entries.map(([title,cents]) => <AccrualLine key={title} title={title} cents={cents}
                    className="pb-1 pl-6 pr-2.5 text-[11px] text-[#636877]" />)}
                </details>;
              })}
            </div>
          ) : <p className="text-xs text-[#636877]">{pending ? 'Подтверждённых начислений по товару пока нет.' : 'За этот день начислений по товару нет.'}</p>}
          {report.preliminary && <p className="text-xs text-[#636877]">{report.marketplace === 'wb' ? 'Дневной отчёт может обновляться.' : report.marketplace==='ym' ? 'ЯМ · продажи по дате доставки, услуги по дате оказания. Учтён буст продаж, общая реклама кабинета не распределена.' : 'Данные за текущий день могут измениться.'}</p>}
          {item?.advertisingEstimated && <p className="text-xs text-[#636877]">Расходы на продвижение взяты из статистики кампаний WB.</p>}
          {report.notices?.map(notice => <p key={notice} className="text-xs text-[#636877]">{notice}</p>)}
          </>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
