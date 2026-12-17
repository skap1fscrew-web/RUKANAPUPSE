export const RNP_BASE_SET = "base";

const uniqueStrings = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === "string"))] : [];

export function getRnpRowCatalog(groups) {
  return {
    tasks:new Map(groups.flatMap(group => group.tasks.map(task => [task.id,task]))),
  };
}

export const getActiveRnpRowSet = profile => profile.sets.find(set => set.id === profile.activeId) ?? profile.sets[0];
export const getVisibleRnpRowIds = set => set.id === RNP_BASE_SET ? set.visible : set.rows;

export function normalizeRnpRowSets(saved, groups, legacy) {
  const {tasks} = getRnpRowCatalog(groups);
  const known = ids => uniqueStrings(ids).filter(id => tasks.has(id));
  const ranks = new Map(legacy.order.map((id,index) => [id,index]));
  const original = [...groups].sort((a,b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
  const defaults = original.map(group => ({id:group.id,rows:group.tasks.slice(1).map(t=>t.id)}));
  // Старые папки могли содержать главную метрику на любой позиции.
  function restore(nodes) {
    const used=new Set(), tree=[];
    for (const node of nodes) {
      const old=node?.id?.startsWith?.("folder:");
      const primary=old ? node.id.slice(7) : node?.id;
      const ids=known(old ? node.rows : [primary,...uniqueStrings(node?.rows)]).filter(id=>!used.has(id));
      if(!ids.length)continue;
      const id=ids.includes(primary)?primary:ids[0];
      ids.forEach(key=>used.add(key));
      tree.push({id,rows:ids.filter(key=>key!==id)});
    }
    return {tree,used};
  }
  const expanded=ids=>uniqueStrings(ids).map(id=>id.replace(/^folder:/,"")).filter(id=>tasks.has(id));
  const migratedVisible = original.filter(group => !legacy.hiddenGroups.includes(group.id))
    .flatMap(group => group.tasks.map(task => task.id).filter(id => legacy.visible.includes(id)));
  const savedSets = Array.isArray(saved?.sets) ? saved.sets : [];
  const storedBase = savedSets.find(set => set?.id === RNP_BASE_SET);
  const {tree,used}=restore(Array.isArray(storedBase?.tree)?storedBase.tree:defaults);
  const newRows=new Set([...tasks.keys()].filter(id=>!used.has(id)));
  const transit=["toClient","fromClient"];
  function insertTransit(owner,id) {
    const cost=owner.rows.indexOf("inventoryCost");
    owner.rows.splice(cost<0?owner.rows.length:cost,0,id);
  }
  for(const group of defaults) {
    if(newRows.has(group.id))tree.push({id:group.id,rows:[]});
    const owner=tree.find(node=>node.id===group.id);
    for(const id of group.rows.filter(key=>newRows.has(key))) {
      if(!owner)tree.push({id,rows:[]});
      else if(transit.includes(id))insertTransit(owner,id);
      else if(id==="adCarts" && owner.rows.includes("adClicks"))owner.rows.splice(owner.rows.indexOf("adClicks")+1,0,id);
      else owner.rows.push(id);
    }
  }
  if (newRows.has("processed") || (!storedBase?.tree && tasks.has("processed"))) {
    const index = tree.findIndex(node => node.id === "processed");
    const [row] = tree.splice(index,1);
    tree.splice(tree.findIndex(node => node.id === "comment" || node.rows.includes("comment"))+1,0,row);
  }
  const visible = Array.isArray(storedBase?.visible)
    ? known([...storedBase.visible,...migratedVisible.filter(id => newRows.has(id) && id !== "adCarts" && !transit.includes(id))]) : migratedVisible;
  if (newRows.has("adCarts") && visible.includes("adClicks") && !visible.includes("adCarts")) visible.push("adCarts");
  if(visible.includes("stock") && visible.includes("totalStock"))
    for(const id of transit)if(newRows.has(id) && !visible.includes(id))visible.push(id);
  function placeActual(nodes, ids) {
    const id="actualRedemption";
    for(const node of nodes)node.rows=node.rows.filter(key=>key!==id);
    const at=nodes.findIndex(node=>node.id===id);
    if(at>=0)nodes.splice(at,1);
    const owner=nodes.find(node=>node.rows.includes("sales"));
    const sale=nodes.findIndex(node=>node.id==="sales");
    if(owner)owner.rows.splice(owner.rows.indexOf("sales")+1,0,id);
    else nodes.splice(sale<0?nodes.length:sale+1,0,{id,rows:[]});
    if(ids.includes("sales")&&!ids.includes(id))ids.push(id);
  }
  if(newRows.has("actualRedemption"))placeActual(tree,visible);
  const base = {id:RNP_BASE_SET,name:"Базовый",tree,visible,
    expanded:expanded(storedBase?.expanded ?? legacy.expanded),
  };
  const usedIds = new Set([base.id]);
  const sets = [base];
  for (const set of savedSets) {
    if (typeof set?.id !== "string" || !set.id || usedIds.has(set.id) || typeof set.name !== "string" || !set.name.trim()) continue;
    usedIds.add(set.id);
    const custom={id:set.id,name:set.name.trim(),rows:known(set.rows)};
    if(Array.isArray(set.tree)){
      const customTree=restore(set.tree);
      const stock=customTree.tree.find(node=>node.id==="totalStock");
      if(stock)for(const id of transit)if(tasks.has(id)&&!customTree.used.has(id)){
        insertTransit(stock,id);
        customTree.used.add(id);
        if(custom.rows.includes("totalStock")&&custom.rows.includes("stock")&&!custom.rows.includes(id))custom.rows.push(id);
      }
      custom.tree=[...customTree.tree,...[...tasks.keys()].filter(id=>!customTree.used.has(id)).map(id=>({id,rows:[]}))];
      if(tasks.has("actualRedemption")&&!customTree.used.has("actualRedemption"))placeActual(custom.tree,custom.rows);
      custom.expanded=expanded(set.expanded);
    }
    if(!custom.tree && tasks.has("actualRedemption") && custom.rows.includes("sales") && !custom.rows.includes("actualRedemption"))
      custom.rows.splice(custom.rows.indexOf("sales")+1,0,"actualRedemption");
    sets.push(custom);
  }
  return {activeId:usedIds.has(saved?.activeId) ? saved.activeId : base.id,sets};
}

export function getRnpTableGroups(set, catalog) {
  const visible=new Set(getVisibleRnpRowIds(set));
  const tree=set.tree ?? set.rows.map(id=>({id,rows:[]}));
  return tree.flatMap(node=>{
    const details=node.rows.filter(id=>visible.has(id)).map(id=>catalog.tasks.get(id)).filter(Boolean);
    const head=visible.has(node.id) ? catalog.tasks.get(node.id) : details.shift();
    if(!head)return [];
    return [{id:node.id,label:head.label,head,details}];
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
  if ((targetId != null && !target && !targetOwner) || (top?.rows.length && (targetOwner || placement === "inside"))) return tree;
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
  if (targetId == null) return [...result,top ?? {id,rows:[]}];
  result.splice(result.findIndex(node => node.id === targetId) + Number(placement === "after"),0,top ?? {id,rows:[]});
  return result;
}
