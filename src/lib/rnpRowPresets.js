import { normalizeRnpRowSettings, RNP_OZON_ROI } from "./rnpRowSettings.js";

export const RNP_PRESET_NAME_LIMIT = 40;

export function defaultRnpPresets(marketplace) {
  const definitions = [
    ["sales", "Продажи", ["orders", "orderSum", "sales"], ["orders", RNP_OZON_ROI]],
    ["ads", "Реклама", ["orders", "internal", "drr", "adViews", "adClicks", "adCtr"], ["internal"]],
    ["stock", "Остатки", ["totalStock", "stock", "ownStock"], ["totalStock"]],
  ];
  return definitions.map(([id, name, visible, expanded]) => ({
    id, name, settings: normalizeRnpRowSettings({
      visible, expanded, commentRowVersion: 1, wbFinancialRowsVersion: 1,
    }, null, marketplace),
  }));
}

export function normalizeRnpPresets(saved, marketplace) {
  if (!Array.isArray(saved?.presets)) return { presets: defaultRnpPresets(marketplace), pinnedId: null };
  const presets = [];
  const ids = new Set();
  for (const preset of saved.presets) {
    if (typeof preset?.id !== "string" || !preset.id || ids.has(preset.id)
      || typeof preset.name !== "string" || !preset.name.trim() || !Array.isArray(preset.settings?.visible)) continue;
    ids.add(preset.id);
    presets.push({
      id: preset.id,
      name: preset.name.trim().slice(0, RNP_PRESET_NAME_LIMIT),
      settings: normalizeRnpRowSettings(preset.settings, null, marketplace),
    });
  }
  return { presets, pinnedId: ids.has(saved.pinnedId) ? saved.pinnedId : null };
}

export function rnpPresetMatches(left, right) {
  return ["visible", "hiddenGroups", "expanded"].every(key => {
    const values = new Set(left[key]);
    return values.size === right[key].length && right[key].every(id => values.has(id));
  }) && left.order.length === right.order.length && left.order.every((id, index) => id === right.order[index]);
}
