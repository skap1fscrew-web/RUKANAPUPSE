const DAY = 86_400_000;
const parseDay = value => Date.parse(value + 'T00:00:00Z');
const isoDay = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);

export function salesPeriods(history, months, unit) {
  const end = new Date(parseDay(history.to) + DAY);
  const start = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, 1);
  const periods = [];
  for (let cursor = start; cursor < end.getTime();) {
    const date = new Date(cursor);
    const weekDay = (date.getUTCDay() + 6) % 7;
    const next = unit === 'month'
      ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
      : cursor + (7 - weekDay) * DAY;
    const stop = Math.min(next, end.getTime());
    let units = 0;
    let covered = 0;
    for (let day = cursor; day < stop; day += DAY) {
      const sold = history.days[isoDay(day)];
      if (!Number.isSafeInteger(sold) || sold < 0) continue;
      units += sold;
      covered++;
    }
    const days = (stop - cursor) / DAY;
    periods.push({
      from: isoDay(cursor),
      to: isoDay(stop - DAY),
      middle: isoDay(cursor + Math.floor(days / 2) * DAY),
      units,
      covered,
      days,
      partial: covered < days || (unit === 'week' && days < 7),
      average: covered ? units / covered : null,
    });
    cursor = stop;
  }
  return periods;
}
