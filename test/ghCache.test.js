import test from 'node:test';
import assert from 'node:assert/strict';
import { cached, forget } from '../functions/lib/ghCache.js';

test('GitHub answers are shared until forgotten; failures are not kept', async () => {
    const store = new Map();
    globalThis.caches = { default: { match: async (k) => store.get(k)?.clone(), put: async (k, r) => { store.set(k, r); }, delete: async (k) => store.delete(k) } };
    const req = new Request('https://x.test/api/status');
    let calls = 0;
    const make = (status = 200) => async () => { calls++; return new Response('{"n":1}', { status }); };
    assert.equal((await cached(req, 'status', 30, make())).headers.get('x-cache'), 'miss');
    const hit = await cached(req, 'status', 30, make());
    assert.deepEqual([hit.headers.get('x-cache'), await hit.text(), calls], ['hit', '{"n":1}', 1]);
    await forget(req, 'status');
    await cached(req, 'status', 30, make());
    assert.equal(calls, 2);
    await cached(req, 'token', 600, make(502));
    await cached(req, 'token', 600, make(502));
    assert.equal(calls, 4);
    delete globalThis.caches;
});
