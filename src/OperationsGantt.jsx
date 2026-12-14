import { useLayoutEffect, useRef, useState } from "react";
import { Bot, ChevronLeft, ChevronRight } from "lucide-react";
import { operationGrid, operationPeriod } from "./lib/taskBoard";
import "./OperationsGantt.css";

const weekdays = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const shortDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });

function periodTitle(dates, length) {
  const first = dates[0], last = dates.at(-1);
  if (!length) {
    const month = first.toLocaleDateString("ru-RU", { month: "long" });
    return month[0].toUpperCase() + month.slice(1) + " " + first.getFullYear();
  }
  const from = first.getMonth() === last.getMonth() ? first.getDate() : shortDate.format(first);
  return from + " – " + shortDate.format(last);
}

function useDaysPerPage(ref) {
  const [length, setLength] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    const touch = window.matchMedia("(pointer: coarse)");
    function measure() {
      const width = node.clientWidth;
      const available = width - node.querySelector("th").offsetWidth;
      const capacity = Math.floor(available / (touch.matches ? 44 : 23));
      setLength(capacity >= 31 ? 0 : capacity >= 14 ? 14 : capacity >= 7 ? 7 : Math.max(1, capacity));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    touch.addEventListener("change", measure);
    measure();
    return () => { observer.disconnect(); touch.removeEventListener("change", measure); };
  }, [ref]);
  return length;
}

export default function OperationsGantt({ operations, done = {}, today, onToggle, onEdit, searching }) {
  const ref = useRef(null);
  const length = useDaysPerPage(ref);
  const [selected, setSelected] = useState(null);
  const anchor = selected ?? new Date(today + "T00:00:00");
  const dates = operationPeriod(anchor, length);
  const move = offset => setSelected(operationPeriod(anchor, length, offset)[0]);
  const { rows, keys, planned, completed, plannedToday, completedToday } = operationGrid(operations, done, dates, today);
  const columns = dates.map((date, i) => ({
    key: keys[i],
    label: shortDate.format(date),
    className: keys[i] === today ? "op-current" : [0, 6].includes(date.getDay()) ? "op-weekend" : "",
    day: date.getDate(),
    weekday: weekdays[date.getDay()],
  }));
  const title = periodTitle(dates, length);

  return <section className="op-gantt" ref={ref} aria-label="Гант операционных задач">
    <div className="op-period">
      <div className="flex items-center gap-2">
        <div className="op-nav">
          <button type="button" aria-label="Предыдущий период" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
          <span aria-live="polite">{title}</span>
          <button type="button" aria-label="Следующий период" onClick={() => move(1)}><ChevronRight size={16} /></button>
        </div>
        <button type="button" onClick={() => setSelected(null)}>Сегодня</button>
      </div>
      <div className="op-progress" aria-live="polite">
        <span>Сегодня выполнено <b>{completedToday} из {plannedToday}</b></span>
        {plannedToday > 0 && <span aria-hidden="true" className="op-track">
          {plannedToday <= 20
            ? Array.from({ length: plannedToday }, (_, i) => <i key={i} data-filled={i < completedToday} />)
            : <i data-filled="true" style={{ flex: "0 0 " + 100 * completedToday / plannedToday + "%" }} />}
        </span>}
      </div>
    </div>
    <table aria-label={"Операционные задачи · " + title}>
      <thead><tr>
        <th scope="col">Задачи <span>{rows.length}</span></th>
        {columns.map(col => <th key={col.key} scope="col" className={col.className} aria-current={col.key === today ? "date" : undefined}>
          <b>{col.day}</b>{col.weekday}
        </th>)}
      </tr></thead>
      <tbody>
        {rows.map(({ op, cells }) => <tr key={op.id}>
          <th scope="row">
            <button type="button" title={"Настроить график · " + op.name} onClick={() => onEdit(op)}>
              <span>{op.name}</span>
              {op.ai && <Bot size={16} className="shrink-0 text-violet-500" aria-label="Используется ИИ" />}
            </button>
          </th>
          {columns.map((col, i) => {
            const checked = cells[i];
            const missed = checked === false && col.key < today;
            const status = checked ? "Выполнено" : missed ? "Пропущено" : "По плану";
            return <td key={col.key} className={col.className}>
              {checked !== null && <label title={col.label + " · " + status}>
                <input type="checkbox" checked={checked} data-missed={missed || undefined}
                  aria-label={op.name + " · " + col.label + (missed ? " · пропущено" : "")}
                  onChange={() => onToggle(op.id, col.key)} />
              </label>}
            </td>;
          })}
        </tr>)}
      </tbody>
    </table>
    {!rows.length ? <div className="py-6 text-center text-[#636879]">
      {searching ? "Операционных задач по запросу не найдено" : "Добавьте операционные задачи в настройках"}
    </div> : <div className="op-legend">
      <span><i className="ap-check" aria-hidden="true" />По плану</span>
      <span><i className="ap-check" data-checked="true" aria-hidden="true" />Выполнено</span>
      <span><i className="ap-check" data-missed="true" aria-hidden="true" />Пропущено</span>
      <span className="ml-auto" aria-live="polite">За период выполнено {completed} из {planned}</span>
    </div>}
  </section>;
}
