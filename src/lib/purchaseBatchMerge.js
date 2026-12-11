import { stableJson } from './stableJson.js';

export const equalPurchaseValue = (left, right) => stableJson(left) === stableJson(right);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const rowsById = rows => new Map(rows.map(row => [row.id, row]));

export function mergePurchaseBatches(base, local, remote) {
  function conflict(path) {
    const error = new Error('В закупках одновременно изменили одно поле. Ваши изменения остались в этой вкладке.');
    error.code = 'PURCHASE_CONFLICT';
    error.path = path;
    throw error;
  }

  function mergeRows(before, edited, saved, path) {
    const baseRows = rowsById(before);
    const localRows = rowsById(edited);
    const remoteRows = rowsById(saved);
    const ids = new Set([...remoteRows.keys(), ...localRows.keys()]);
    const result = [];
    for (const id of ids) {
      const row = mergeValue(baseRows.get(id), localRows.get(id), remoteRows.get(id), [...path, id]);
      if (row !== undefined) result.push(row);
    }
    return result;
  }

  function mergeValue(before, edited, saved, path) {
    if (equalPurchaseValue(edited, before) || equalPurchaseValue(edited, saved)) return saved;
    if (equalPurchaseValue(saved, before)) return edited;

    const field = path.at(-1);
    if ((field === 'items' || field === 'payments') && Array.isArray(edited) && Array.isArray(saved)
      && (before === undefined || Array.isArray(before))) {
      return mergeRows(before || [], edited, saved, path);
    }
    if (isRecord(edited) && isRecord(saved) && (isRecord(before) || (before === undefined && path.length > 3))) {
      const keys = new Set([...Object.keys(before || {}), ...Object.keys(edited), ...Object.keys(saved)]);
      return Object.fromEntries([...keys].flatMap(key => {
        const value = mergeValue(before?.[key], edited[key], saved[key], [...path, key]);
        return value === undefined ? [] : [[key, value]];
      }));
    }
    return conflict(path);
  }

  if (equalPurchaseValue(base, remote)) return local;
  return mergeRows(base, local, remote, []);
}
