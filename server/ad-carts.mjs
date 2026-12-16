// Отсутствие хотя бы одного слагаемого не должно давать частичную сумму.
export function cartCount(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function addCarts(item, count, first) {
  const prior = first ? 0 : cartCount(item.carts);
  const next = cartCount(count);
  if (prior == null || next == null || !Number.isSafeInteger(prior + next)) delete item.carts;
  else item.carts = prior + next;
}

// В закрытом дне дополняем только новый счётчик по совпавшим показам и кликам.
export function enrichFrozenCarts(previous, incoming) {
  const items = {...previous};
  for (const [id, old] of Object.entries(previous)) {
    const next = incoming[id];
    if (old.carts == null && next?.carts != null && old.views === next.views && old.clicks === next.clicks) {
      items[id] = {...old, carts:next.carts};
    }
  }
  const cartsComplete = Object.keys(incoming).every(id => Object.hasOwn(items,id)) &&
    Object.values(items).every(item => item.carts != null);
  return {items,cartsComplete};
}
