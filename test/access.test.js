import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { accessCertsFetcher, verifyAccessJwt } from '../functions/lib/access.js';

const { subtle } = webcrypto;
const b64url = (buf) => Buffer.from(buf).toString('base64url');

const keyPair = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await subtle.exportKey('jwk', keyPair.publicKey)), kid: 'k1', alg: 'RS256' };
const fetchCerts = async () => ({ keys: [jwk] });

const NOW = 1_800_000_000;
const OPTS = { teamDomain: 'kiwi.cloudflareaccess.com', aud: 'aud-tag', ownerEmail: 'owner@example.com', fetchCerts, now: () => NOW };

async function sign(claims, { kid = 'k1', key = keyPair.privateKey } = {}) {
    const head = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
    const body = b64url(JSON.stringify({ iss: 'https://kiwi.cloudflareaccess.com', aud: ['aud-tag'], email: 'owner@example.com', exp: NOW + 60, iat: NOW, ...claims }));
    const sig = await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
}

test('a valid owner token passes', async () => {
    assert.deepEqual(await verifyAccessJwt(await sign({}), OPTS), { email: 'owner@example.com' });
});
test('email match ignores case', async () => {
    assert.equal((await verifyAccessJwt(await sign({ email: 'Owner@Example.com' }), OPTS)).email, 'Owner@Example.com');
});
test('wrong aud throws', async () => {
    await assert.rejects(verifyAccessJwt(await sign({ aud: ['other'] }), OPTS), /aud/);
});
test('expired token throws', async () => {
    await assert.rejects(verifyAccessJwt(await sign({ exp: NOW - 1 }), OPTS), /expired/);
});
test('different email throws', async () => {
    await assert.rejects(verifyAccessJwt(await sign({ email: 'someone@else.com' }), OPTS), /email/);
});
test('wrong issuer throws', async () => {
    await assert.rejects(verifyAccessJwt(await sign({ iss: 'https://evil.cloudflareaccess.com' }), OPTS), /iss/);
});
test('signature from another key throws', async () => {
    const other = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
    await assert.rejects(verifyAccessJwt(await sign({}, { key: other.privateKey }), OPTS), /signature/);
});
test('unknown kid throws', async () => {
    await assert.rejects(verifyAccessJwt(await sign({}, { kid: 'nope' }), OPTS), /key/);
});
test('missing or garbage token throws', async () => {
    await assert.rejects(verifyAccessJwt('', OPTS));
    await assert.rejects(verifyAccessJwt('a.b', OPTS));
});
test('alg none is rejected', async () => {
    const head = b64url(JSON.stringify({ alg: 'none', kid: 'k1' }));
    const body = b64url(JSON.stringify({ iss: 'https://kiwi.cloudflareaccess.com', aud: ['aud-tag'], email: 'owner@example.com', exp: NOW + 60 }));
    await assert.rejects(verifyAccessJwt(`${head}.${body}.`, OPTS), /alg/);
});

import { onRequest } from '../functions/_middleware.js';
test('middleware names missing settings, never values, before any auth', async () => {
    const res = await onRequest({ request: new Request('https://x/'), env: { ACCESS_AUD: 'secret-aud', GITHUB_REPO: 'a/b' }, next: () => assert.fail('passed') });
    assert.equal(res.status, 503);
    const text = await res.text();
    assert.match(text, /ACCESS_TEAM_DOMAIN, OWNER_EMAIL, GITHUB_TOKEN not set/);
    assert.doesNotMatch(text, /secret-aud/);
});

test('middleware lets only POST /api/github-hook through without an Access token', async () => {
    const env = { ACCESS_TEAM_DOMAIN: 't', ACCESS_AUD: 'a', OWNER_EMAIL: 'o@x', GITHUB_REPO: 'a/b', GITHUB_TOKEN: 'k' };
    const through = await onRequest({ request: new Request('https://x/api/github-hook', { method: 'POST' }), env, next: () => new Response('next') });
    assert.equal(await through.text(), 'next');
    for (const req of [new Request('https://x/api/github-hook'), new Request('https://x/api/status', { method: 'POST' })]) {
        assert.equal((await onRequest({ request: req, env, next: () => assert.fail('passed') })).status, 403);
    }
});

test('only the owner gets past the middleware, and one certs fetch serves every request', async (t) => {
    const { onRequest } = await import('../functions/_middleware.js?fresh'); // its own certs cache
    const certs = t.mock.method(globalThis, 'fetch', async () => Response.json({ keys: [jwk] }));
    const env = { ACCESS_TEAM_DOMAIN: OPTS.teamDomain, ACCESS_AUD: OPTS.aud, OWNER_EMAIL: OPTS.ownerEmail, GITHUB_REPO: 'a/b', GITHUB_TOKEN: 'k' };
    const ask = async (claims) => onRequest({ env, next: () => new Response('page'), request: new Request('https://x/api/companies', {
        headers: { 'cf-access-jwt-assertion': await sign({ exp: Date.now() / 1000 + 60, ...claims }) }, // the real clock here
    }) });
    assert.equal(await (await ask({})).text(), 'page');
    for (const claims of [{ email: 'other@example.com' }, { exp: undefined }, { exp: 1 }, { aud: 'other' }, { iss: 'https://evil.example' }]) {
        assert.equal((await ask(claims)).status, 403, JSON.stringify(claims));
    }
    assert.equal(certs.mock.callCount(), 1);
    assert.equal(certs.mock.calls[0].arguments[0], `https://${OPTS.teamDomain}/cdn-cgi/access/certs`);
});

test('a failed certs fetch is not kept: the next request asks again', async (t) => {
    let up = false;
    t.mock.method(globalThis, 'fetch', async () => (up ? Response.json({ keys: [jwk] }) : new Response('', { status: 503 })));
    const certs = accessCertsFetcher('t.example');
    await assert.rejects(certs(), /503/);
    up = true;
    assert.deepEqual((await certs()).keys.map((k) => k.kid), ['k1']);
});

test('a single aud string is read; a token with no email never matches an empty owner', async () => {
    assert.equal((await verifyAccessJwt(await sign({ aud: 'aud-tag' }), OPTS)).email, OPTS.ownerEmail);
    for (const email of ['', undefined]) await assert.rejects(verifyAccessJwt(await sign({ email }), { ...OPTS, ownerEmail: '' }), /email/);
});
