export const RNP_BASE_SET = "base";

const folderLabels = {
  orders:"Заказы", ozonRoi:"Финансы", priceBefore:"Цены", internal:"Реклама",
  totalStock:"Остатки", roiForecast:"Прогнозы", bloggers:"Продвижение",
};
const folderId = id => "folder:" + id;
const uniqueStrings = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === "string"))] : [];

export function getRnpRowCatalog(groups) {
  return {
    tasks:new Map(groups.flatMap(group => group.tasks.map(task => [task.id,task]))),
    folders:new Map(groups.filter(group => group.tasks.length > 1)
      .map(group => [folderId(group.id),{label:folderLabels[group.id] ?? group.label, primary:group.id}])),
  };
}

export const getActiveRnpRowSet = profile => profile.sets.find(set => set.id === profile.activeId) ?? profile.sets[0];
export const getVisibleRnpRowIds = set => set.id === RNP_BASE_SET ? set.visible : set.rows;

export function normalizeRnpRowSets(saved, groups, legacy) {
  const {tasks,folders} = getRnpRowCatalog(groups);
  const known = ids => uniqueStrings(ids).filter(id => tasks.has(id));
  const ranks = new Map(legacy.order.map((id,index) => [id,index]));
  const original = [...groups].sort((a,b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
  const defaultTree = original.map(group => group.tasks.length > 1
    ? {id:folderId(group.id), rows:group.tasks.map(task => task.id)} : {id:group.id});
  const migratedVisible = original.filter(group => !legacy.hiddenGroups.includes(group.id))
    .flatMap(group => group.tasks.map(task => task.id).filter(id => legacy.visible.includes(id)));
  const savedSets = Array.isArray(saved?.sets) ? saved.sets : [];
  const storedBase = savedSets.find(set => set?.id === RNP_BASE_SET);
  const rowsUsed = new Set(), foldersUsed = new Map(), tree = [];
  function addRows(ids) {
    return known(ids).filter(id => {
      if (rowsUsed.has(id)) return false;
      rowsUsed.add(id);
      return true;
    });
  }
  for (const node of Array.isArray(storedBase?.tree) ? storedBase.tree : defaultTree) {
    if (folders.has(node?.id) && !foldersUsed.has(node.id)) {
      const folder = {id:node.id, rows:addRows(node.rows)};
      foldersUsed.set(node.id,folder);
      tree.push(folder);
    } else if (addRows([node?.id]).length) tree.push({id:node.id});
  }
  const newRows = new Set([...tasks.keys()].filter(id => !rowsUsed.has(id)));
  for (const node of defaultTree) {
    if (node.rows) {
      const add = addRows(node.rows);
      const existing = foldersUsed.get(node.id);
      if (existing) {
        for (const id of add) {
          const clicks = existing.rows.indexOf("adClicks");
          if (id === "adCarts" && clicks >= 0) existing.rows.splice(clicks + 1, 0, id);
          else existing.rows.push(id);
        }
      } else tree.push({id:node.id,rows:add});
    } else if (addRows([node.id]).length) tree.push(node);
  }
  const visible = Array.isArray(storedBase?.visible)
    ? known([...storedBase.visible,...migratedVisible.filter(id => newRows.has(id) && id !== "adCarts")]) : migratedVisible;
  if (newRows.has("adCarts") && visible.includes("adClicks") && !visible.includes("adCarts")) visible.push("adCarts");
  const base = {id:RNP_BASE_SET,name:"Базовый",tree,visible,
    expanded:uniqueStrings(storedBase?.expanded ?? legacy.expanded.map(folderId)).filter(id => folders.has(id)),
  };
  const usedIds = new Set([base.id]);
  const sets = [base];
  for (const set of savedSets) {
    if (typeof set?.id !== "string" || !set.id || usedIds.has(set.id) || typeof set.name !== "string" || !set.name.trim()) continue;
    usedIds.add(set.id);
    sets.push({id:set.id,name:set.name.trim(),rows:known(set.rows)});
  }
  return {activeId:usedIds.has(saved?.activeId) ? saved.activeId : base.id,sets};
}

export function getRnpTableGroups(set, catalog) {
  const task = id => catalog.tasks.get(id);
  if (set.id !== RNP_BASE_SET) return set.rows.map(task).filter(Boolean)
    .map(head => ({id:head.id,label:head.label,head,details:[]}));

  const visible = new Set(set.visible);
  return set.tree.flatMap(node => {
    if (!node.rows) {
      const head = visible.has(node.id) && task(node.id);
      return head ? [{id:head.id,label:head.label,head,details:[]}] : [];
    }
    const details = node.rows.filter(id => visible.has(id)).map(task).filter(Boolean);
    if (!details.length) return [];
    const folder = catalog.folders.get(node.id);
    // У прежних групп заголовком служит первая включённая метрика.
    const head = node.rows[0] === folder.primary ? details.shift() : null;
    return [{id:node.id,label:head?.label ?? folder.label,head,details}];
  });
}

export function reorderRnpItems(items, index, step) {
  const next = index + step;
  if (index < 0 || index >= items.length || next < 0 || next >= items.length) return items;
  const result = [...items];
  [result[index],result[next]] = [result[next],result[index]];
  return result;
}

export function moveRnpTreeItem(tree, id, targetId, placement) {
  if (id === targetId) return tree;
  const top = tree.find(node => node.id === id);
  const owner = tree.find(node => node.rows?.includes(id));
  if (!top && !owner) return tree;
  const target = tree.find(node => node.id === targetId);
  const targetOwner = tree.find(node => node.rows?.includes(targetId));
  if ((targetId != null && !target && !targetOwner) || (top?.rows && (targetOwner || placement === "inside"))) return tree;
  if (placement === "inside" && (!target?.rows || owner?.id === target.id)) return tree;

  const result = tree.filter(node => node.id !== id).map(node => node.id === owner?.id
    ? {...node,rows:node.rows.filter(rowId => rowId !== id)} : node);
  if (placement === "inside") return result.map(node => node.id === targetId ? {...node,rows:[...node.rows,id]} : node);
  if (targetOwner) return result.map(node => {
    if (node.id !== targetOwner.id) return node;
    const rows = [...node.rows];
    rows.splice(rows.indexOf(targetId) + Number(placement === "after"),0,id);
    return {...node,rows};
  });
  if (targetId == null) return [...result,top ?? {id}];
  result.splice(result.findIndex(node => node.id === targetId) + Number(placement === "after"),0,top ?? {id});
  return result;
}
