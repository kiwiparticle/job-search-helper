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

test('file reads: an unchanged file is a free 304, a failing GitHub serves the kept copy, none kept says when it resets', async () => {
    const { makeGithub } = await import('../functions/lib/github.js');
    const { handleData } = await import('../functions/lib/handlers.js');
    const store = new Map();
    globalThis.caches = { default: { match: async (k) => store.get(k)?.clone(), put: async (k, r) => { store.set(k, r); }, delete: async (k) => store.delete(k) } };
    const limited = () => new Response('limit', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1797264987' } });
    let next;
    const sent = [];
    const gh = makeGithub({ token: 't', repo: 'o/r', cacheBase: 'https://x.test', fetchImpl: async (url, init) => { sent.push(init.headers['if-none-match']); return next(); } });
    next = () => new Response('v1', { headers: { etag: '"a"' } });
    assert.equal(await (await gh.getRaw('applications/k/meta.json')).text(), 'v1');
    next = () => new Response(null, { status: 304 });
    const same = await gh.getRaw('applications/k/meta.json');
    assert.deepEqual([await same.text(), same.headers.has('x-stale'), sent[1]], ['v1', false, '"a"']);
    next = limited;
    const stale = await handleData('applications/k/meta.json', { gh });
    assert.deepEqual([stale.status, stale.headers.get('x-stale'), await stale.text()], [200, '1', 'v1']);
    const none = await handleData('applications/other.json', { gh });
    assert.deepEqual([none.status, await none.json()], [503, { error: "GitHub's hourly limit is used up.", resetAt: '2026-12-14T16:16:27.000Z' }]);
    delete globalThis.caches;
});
