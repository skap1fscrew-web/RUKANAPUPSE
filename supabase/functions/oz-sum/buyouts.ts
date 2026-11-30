// CSV Ozon: разделитель ;, кавычки и переносы внутри полей.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (c === ';' && !quoted) { row.push(field); field = ""; }
    else if ((c === '\n' || c === '\r') && !quoted) { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); if (row.some(Boolean)) rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
export function aggregateBuyouts(text: string, from: string, to: string) {
  const [head, ...rows] = parseCsv(text.replace(/^\uFEFF/, ""));
  const indexes = ["Статус", "Дата доставки", "Артикул", "Количество", "Номер отправления", "SKU"].map(k => head?.indexOf(k) ?? -1);
  if (indexes.some(i => i < 0)) throw new Error("Ozon изменил столбцы отчёта выкупов");
  const [status, date, article, qty, posting, sku] = indexes;
  const data: Record<string, Record<string, number>> = {}, seen = new Set<string>();
  for (const row of rows) {
    if (row[status] !== "Доставлен") continue;
    const day = row[date]?.slice(0, 10), code = row[article]?.trim().split('_')[0];
    if (!day || day < from || day > to || !code) continue;
    const key = [row[posting], row[sku], row[article]].join('|'); if (seen.has(key)) continue; seen.add(key);
    const n = Number(row[qty]?.replace(',', '.')); if (!Number.isFinite(n) || n <= 0) continue;
    const values = data[day] || (data[day] = {}); values[code] = (values[code] || 0) + n;
  }
  return data;
}
