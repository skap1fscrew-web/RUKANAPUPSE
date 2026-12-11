const cache = new Map();

export function ozonProductDisplay(product) {
  const first = value => Array.isArray(value)?value[0]:value;
  const name = typeof product.name==='string'?product.name.trim():'';
  const image = [product.image,first(product.primary_image),first(product.images)]
    .find(url=>typeof url==='string'&&URL.canParse(url)&&new URL(url).protocol==='https:');
  return {...(name?{name}:{}),...(image?{image}:{})};
}

export async function lookupOzonProductDisplays(config,offers,fetcher=fetch) {
  const profiles = new Map();
  if (!config.apiKey || !offers.length) return profiles;
  const now = Date.now();
  const keyOf = offer => JSON.stringify([config.clientId,offer]);
  for (const [key,entry] of cache) if (entry.expiresAt<=now) cache.delete(key);
  const missing = [];
  for (const offer of new Set(offers)) {
    const saved = cache.get(keyOf(offer));
    if (saved) {
      if (saved.profile) profiles.set(offer,saved.profile);
    } else missing.push(offer);
  }
  const signal = AbortSignal.timeout(3000);
  for (let offset=0;offset<missing.length;offset+=100) {
    const batch = missing.slice(offset,offset+100);
    let response;
    try {
      response = await fetcher('https://api-seller.ozon.ru/v3/product/info/list',{
        method:'POST',signal,headers:{'Client-Id':config.clientId,'Api-Key':config.apiKey,'Content-Type':'application/json'},
        body:JSON.stringify({offer_id:batch}),
      });
      if (!response.ok) break;
      const {items} = await response.json();
      if (!Array.isArray(items)) break;
      const requested = new Set(batch);
      for (const item of items) {
        if (requested.has(item?.offer_id)) profiles.set(item.offer_id,ozonProductDisplay(item));
      }
    } catch { break; }
    for (const offer of batch) {
      const profile = profiles.get(offer);
      cache.set(keyOf(offer),{profile,expiresAt:now+(profile?1800000:300000)});
    }
  }
  return profiles;
}
