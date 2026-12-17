import React from 'react';
import {Boxes, ChevronDown, Maximize2, RefreshCw, Truck, Undo2, Warehouse} from 'lucide-react';

const formatNumber = new Intl.NumberFormat('ru-RU');
const formatTime = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
});
const amount = value => value == null ? '—' : formatNumber.format(value);
const timeLabel = value => Number.isFinite(Date.parse(value)) ? `Обновлено ${formatTime.format(new Date(value))}` : undefined;
const totalLabel = stock => stock.total == null ? 'Нет данных' : stock.complete ? 'шт. всего' : 'шт. подтверждено';

export function ProductStockPreview({stock, onOpen}) {
  const rows = [
    {label: 'Наш склад', value: stock.own, Icon: Warehouse},
    {label: 'Склады МП', value: stock.marketStocks, Icon: Boxes},
    {label: 'В пути к покупателю', value: stock.to, Icon: Truck},
    {label: 'В пути от покупателя', value: stock.from, Icon: Undo2},
  ];
  return (
    <button type="button" aria-label="Раскрыть остатки" onClick={onOpen} className="group relative flex h-full flex-col rounded-2xl border border-neutral-200 bg-white p-4 text-left transition hover:border-[#C7CED9] hover:shadow-sm">
      <Maximize2 size={13} aria-hidden="true" className="absolute right-3 top-3 text-[#959DAD] transition group-hover:text-[#636877]" />
      <span className="text-sm font-semibold uppercase text-[#636877]">Остатки</span>
      <span className="mt-1 text-2xl font-bold tabular-nums text-[#1E2023]">
        {amount(stock.total)} <span className="text-xs font-medium text-[#646C7C]">{totalLabel(stock)}</span>
      </span>
      <span className="mt-2 grid w-full gap-1">
        {rows.map(({label, value, Icon}) => (
          <span key={label} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 text-[#646C7C]"><Icon size={13} className="shrink-0" aria-hidden="true" />{label}</span>
            <span className="font-semibold tabular-nums" title={value == null ? 'Нет данных' : undefined}>{amount(value)}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

const SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const rank = size => SIZES.includes(size) ? SIZES.indexOf(size) : SIZES.length;
const rubles = value => value == null ? '—' : `${amount(Math.round(value))} ₽`;

function StockSizes({stock, code, storeName, updatedAt, msReady, msLoading, onFetchMs}) {
  const rows = stock.msRows.map(row => {
    const size = String(row.code).split('_')[1] || '—';
    const number = /\((\d+)\)/.exec(row.name || '')?.[1];
    return {...row, size, number};
  }).sort((a, b) => rank(a.size) - rank(b.size) || a.size.localeCompare(b.size, 'ru', {numeric: true}));
  const totalReserve = rows.reduce((total, row) => total + (row.reserve || 0), 0);
  const totalCost = rows.every(row => row.cost > 0) ? rows.reduce((total, row) => total + row.stock * row.cost, 0) : null;
  return (
    <details className="group mt-4 border-t border-[#E1E3E9]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2.5 text-sm font-semibold text-[#1E2023]">
        Наш склад по размерам
        <ChevronDown size={15} aria-hidden="true" className="text-[#646C7C] group-open:rotate-180" />
      </summary>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#646C7C]">
        <span>МойСклад · {storeName || 'Склад проекта не настроен'}</span>
        <div className="flex flex-wrap items-center gap-2">
          {rows.length > 0 && <span>{timeLabel(updatedAt)}</span>}
          <button type="button" onClick={onFetchMs} disabled={!msReady || msLoading} className="inline-flex items-center gap-1 rounded-md border border-[#C7CED9] px-2 py-0.5 font-semibold hover:bg-[#F6F7F9] disabled:opacity-50">
            <RefreshCw size={12} aria-hidden="true" />{msLoading ? 'Обновляем…' : 'Обновить'}
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="py-2 text-sm text-[#646C7C]">
          {!code ? 'У товара нет кода' : !msReady ? 'МойСклад не подключён' : msLoading ? 'Загружаем остатки…' : `По коду ${code} нет подтверждённых данных нашего склада`}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-label="Наш склад по размерам" className="w-full text-left text-xs tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5">
            <thead className="bg-[#F6F7F9] text-[#646C7C]"><tr>
              <th scope="col">Размер</th><th scope="col">Код МС</th><th scope="col" className="text-right">Остаток</th>
              <th scope="col" className="text-right">Резерв</th><th scope="col" className="text-right">Себестоимость</th><th scope="col" className="text-right">Сумма</th>
            </tr></thead>
            <tbody>{rows.map(row => (
              <tr key={row.id || row.code} className="border-t border-[#E1E3E9]">
                <th scope="row">{row.size}{row.number ? ` (${row.number})` : ''}</th><td>{row.code}</td>
                <td className="text-right font-semibold">{amount(row.stock)}</td><td className="text-right">{amount(row.reserve ?? 0)}</td>
                <td className="text-right" title={row.costSrc === 'supply' ? `Последняя приёмка ${row.costAt || ''}` : 'Из отчёта МойСклад'}>{rubles(row.cost || null)}</td>
                <td className="text-right">{rubles(row.cost ? row.stock * row.cost : null)}</td>
              </tr>
            ))}</tbody>
            <tfoot className="bg-[#F6F7F9] font-semibold"><tr>
              <th scope="row" colSpan={2}>Итого по складу</th><td className="text-right">{amount(stock.own)}</td><td className="text-right">{amount(totalReserve)}</td>
              <td /><td className="text-right">{rubles(totalCost)}</td>
            </tr></tfoot>
          </table>
        </div>
      )}
    </details>
  );
}

export function ProductStockDetails({stock, product, storeName, updatedAt, msReady, msLoading, onFetchMs}) {
  const rows = [{key: 'own', name: 'Наш склад', color: '#169B55', stock: stock.own, updatedAt}, ...stock.markets];
  return (
    <>
      <div className="mb-3 text-2xl font-bold tabular-nums text-[#1E2023]">
        {amount(stock.total)} <span className="text-xs font-medium text-[#646C7C]">{totalLabel(stock)}</span>
      </div>
      <div className="overflow-hidden rounded-xl">
        <table aria-label="Остатки по источникам, шт." className="w-full text-[11px] tabular-nums sm:text-xs [&_td]:px-1.5 [&_td]:py-2 [&_th]:px-1.5 [&_th]:py-2 sm:[&_td]:px-2.5 sm:[&_th]:px-2.5">
          <thead className="bg-[#F6F7F9] text-[#646C7C]"><tr>
            <th scope="col" className="text-left font-semibold">Источник</th>
            <th scope="col" className="text-right font-semibold">На складе</th>
            <th scope="col" className="text-right font-semibold">К покупателю</th>
            <th scope="col" className="text-right font-semibold">От покупателя</th>
            <th scope="col" className="text-right font-semibold">Всего</th>
          </tr></thead>
          <tbody>{rows.map(row => {
            const values = row.key === 'own' ? [row.stock] : [row.stock, row.to, row.from];
            const known = values.filter(value => value != null);
            return (
              <tr key={row.key} className="border-t border-[#E1E3E9]">
                <th scope="row" className="text-left font-semibold" title={known.length ? timeLabel(row.updatedAt) : 'Нет данных'}>
                  <i className="mr-1 inline-block h-1.5 w-1.5 rounded-full" aria-hidden="true" style={{background: row.color}} />
                  {row.name}
                  {row.key === 'own' && <span className="block font-medium text-[#646C7C]">МойСклад</span>}
                </th>
                <td className="text-right" title={row.stock == null ? 'Нет данных' : row.key === 'ozon' ? 'Доступные и зарезервированные единицы на складах Ozon' : undefined}>{amount(row.stock)}</td>
                <td className="text-right" title={row.key === 'own' ? 'Доставка учитывается у маркетплейса' : row.to == null ? 'Нет данных' : undefined}>{amount(row.to)}</td>
                <td className="text-right" title={row.key === 'own' ? 'Доставка учитывается у маркетплейса' : row.from == null ? 'Нет данных' : undefined}>{amount(row.from)}</td>
                <td className="text-right font-semibold" title={known.length < values.length ? 'Только подтверждённая часть' : undefined}>
                  {amount(known.length ? known.reduce((total, value) => total + value, 0) : null)}
                </td>
              </tr>
            );
          })}</tbody>
          <tfoot className="bg-[#1E2023] font-semibold text-white"><tr>
            <th scope="row" className="text-left">{stock.complete ? 'Итого' : 'Подтверждено'}</th>
            <td className="text-right">{amount(stock.stock)}</td><td className="text-right">{amount(stock.to)}</td>
            <td className="text-right">{amount(stock.from)}</td><td className="text-right">{amount(stock.total)}</td>
          </tr></tfoot>
        </table>
      </div>
      <StockSizes stock={stock} code={product.code} storeName={storeName} updatedAt={updatedAt} msReady={msReady} msLoading={msLoading} onFetchMs={onFetchMs} />
      <p className="mt-1 text-[11px] text-[#646C7C]">FBS до передачи площадке учитывается на нашем складе один раз.</p>
    </>
  );
}
