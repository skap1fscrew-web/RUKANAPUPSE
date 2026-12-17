export const RNP_STOCK_METRICS = ["totalStock", "stock", "ownStock", "toClient", "fromClient", "inventoryCost"];
export const RNP_OZON_ACCRUALS = "ozonAccruals";
export const RNP_OZON_SALES_PRICE = "ozonSalesPrice";
export const RNP_OZON_TAX = "ozonTax";
export const RNP_OZON_PROFIT = "ozonProfit";
export const RNP_OZON_ROI = "ozonRoi";
export const RNP_COMMENT_ROW = "comment";
export const RNP_REDEMPTION_WINDOW = 28;
export const RNP_FINANCE_ROWS = [RNP_OZON_ROI, RNP_OZON_ACCRUALS, RNP_OZON_SALES_PRICE, RNP_OZON_TAX, RNP_OZON_PROFIT];


const primaryGroups = [
  ["orders", "orderSum"],
  RNP_FINANCE_ROWS,
  ["priceBefore", "priceAfter", "priceDisc"],
  ["internal", "drr", "adViews", "adClicks", "adCarts", "adCtr"],
  RNP_STOCK_METRICS,
];
const promotion = ["bloggers", "vykupy", "razdachi", "stars", "wibes"];
export const RNP_AUTOMATIC_ROWS = [
  ...primaryGroups.flat(), "roiForecast", "logistics", "rating", "redemptionForecast", "sales",
];
const definitions = [
  primaryGroups[0],
  [...RNP_FINANCE_ROWS, "sales", "actualRedemption"],
  [RNP_COMMENT_ROW],
  ["processed"],
  ...primaryGroups.slice(2),
  ["roiForecast", "logistics", "redemptionForecast"],
  [...promotion, "rating"],
];
const defaultRows = [...RNP_AUTOMATIC_ROWS, ...promotion];

export function normalizeRnpRowSettings(saved, legacyRows, marketplace) {
  const legacy = Array.isArray(legacyRows) ? [...new Set(legacyRows.filter(id => id !== "promo"))] : null;
  if (legacy?.includes("adClicks") && !legacy.includes("adCarts")) legacy.push("adCarts");
  const usesLegacyDefaults = legacy && legacy.length === RNP_AUTOMATIC_ROWS.length &&
    RNP_AUTOMATIC_ROWS.every(id => legacy.includes(id));
  const list = (value, fallback = []) => Array.isArray(value)
    ? [...new Set(value.filter(id => typeof id === "string" && id !== "promo"))] : fallback;
  const visible = list(saved?.visible, !legacy || usesLegacyDefaults ? [...defaultRows] : legacy);
  if (visible.includes("adClicks") && !visible.includes("adCarts") && saved?.cartRowVersion !== 1) visible.push("adCarts");
  if (saved?.commentRowVersion !== 1 && !visible.includes(RNP_COMMENT_ROW)) visible.push(RNP_COMMENT_ROW);
  if(visible.includes("stock") && visible.includes("totalStock") && saved?.transitVersion!==1)
    for(const id of ["toClient","fromClient"])if(!visible.includes(id))visible.push(id);
  if (saved?.processedRowVersion !== 1 && !visible.includes("processed")) visible.push("processed");
  if (["ozon","ym"].includes(marketplace) && visible.includes("sales") && !visible.includes("actualRedemption") && !saved?.actualRedemptionVersion) visible.push("actualRedemption");
  if (marketplace === "ym" && !saved?.ymFinancialRowsVersion) {
    for (const id of RNP_FINANCE_ROWS) if (!visible.includes(id)) visible.push(id);
  }
  if (marketplace === "wb" && saved?.wbFinancialRowsVersion !== 1) {
    for (const id of RNP_FINANCE_ROWS) if (!visible.includes(id)) visible.push(id);
  }
  return {
    visible,
    commentRowVersion: 1,
    transitVersion: 1,
    processedRowVersion: 1,
    cartRowVersion: 1,
    ...(["ozon","ym"].includes(marketplace)?{actualRedemptionVersion:1}:{}),
    ...(marketplace === "ym" ? {ymFinancialRowsVersion:1} : {}),
    ...(marketplace === "wb" ? {wbFinancialRowsVersion:1} : {}),
    hiddenGroups: list(saved?.hiddenGroups),
    order: list(saved?.order),
    expanded: list(saved?.expanded),
  };
}

export function getRnpMetricGroups(tasks, order) {
  const remaining = new Map(tasks.map(task => [task.id, task]));
  const groups = [];
  for (const [id, ...children] of definitions) {
    // На площадках без фактического ROI «Выкупы» доступны отдельной строкой.
    const header = remaining.get(id);
    if (!header) continue;
    const members = [header, ...children.map(key => remaining.get(key)).filter(Boolean)];
    for (const task of members) remaining.delete(task.id);
    groups.push({id, label:header.label, tasks:members});
  }
  for (const task of remaining.values()) groups.push({id:task.id,label:task.label,tasks:[task]});
  const ranks = new Map(order.map((id,index) => [id,index]));
  return groups.sort((a,b) => (ranks.get(a.id) ?? order.length) - (ranks.get(b.id) ?? order.length));
}

export function getVisibleRnpGroups(groups, settings) {
  const visible = new Set(settings.visible), hidden = new Set(settings.hiddenGroups);
  return groups.flatMap(group => {
    if (hidden.has(group.id)) return [];
    const tasks = group.tasks.filter(task => visible.has(task.id));
    return tasks.length ? [{...group,tasks}] : [];
  });
}

export function moveRnpMetricGroup(groups, id, step) {
  const order = groups.map(group => group.id);
  const index = order.indexOf(id);
  const next = index + step;
  if (index >= 0 && next >= 0 && next < order.length) {
    [order[index],order[next]] = [order[next],order[index]];
  }
  return order;
}

// Ноль для отсутствующего товара допустим только в новом полном дневном отчёте.
export function rnpAdCarts(meta, items, key) {
  if (!meta?.complete || !items || !key) return null;
  if (!Object.hasOwn(items, key)) return meta.cartsComplete === true ? 0 : null;
  const value = items[key]?.carts;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
