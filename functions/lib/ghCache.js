// GitHub answers shared by every tab and device for `ttl` seconds (Cloudflare Cache API), so polling pages
// don't run the owner's token into GitHub's 5,000-an-hour limit. Only 200s are kept. Response header x-cache: hit|miss.
const keyUrl = (request, key) => new URL(`/__gh-cache/${key}`, request.url).toString();

export async function cached(request, key, ttl, make) {
    const cache = globalThis.caches?.default;
    if (!cache) return make();
    const hit = await cache.match(keyUrl(request, key));
    if (hit) { const r = new Response(hit.body, hit); r.headers.set('x-cache', 'hit'); return r; }
    const res = await make();
    res.headers.set('x-cache', 'miss');
    if (res.status === 200) { const c = res.clone(); c.headers.set('cache-control', `max-age=${ttl}`); await cache.put(keyUrl(request, key), c); }
    return res;
}

// After an action starts a run, the next poll should see it.
export async function forget(request, ...keys) {
    const cache = globalThis.caches?.default;
    if (cache) await Promise.all(keys.map((k) => cache.delete(keyUrl(request, k))));
}
