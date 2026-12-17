const utf8ToB64 = (text) => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
};
const b64ToUtf8 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

// GitHub's 403/429 with no requests left: status 429 and the time it resets, so the page can say when to come back.
export function rateLimit(res) {
    if (![403, 429].includes(res.status) || res.headers.get('x-ratelimit-remaining') !== '0') return null;
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    return reset ? new Date(reset * 1000).toISOString() : '';
}

// onDispatch(workflow, inputs, run) hears each dispatch with GitHub's { workflow_run_id, html_url }.
// cacheBase (the site's origin) turns on kept copies for file reads: see `read`.
export function makeGithub({ token, repo, fetchImpl = fetch, onDispatch, cacheBase }) {
    const api = (path, init = {}) => fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'job-search-board', 'x-github-api-version': '2022-11-28', ...(init.headers ?? {}) },
    });
    const fail = async (res) => {
        const resetAt = rateLimit(res);
        const e = new Error(resetAt != null ? "GitHub's hourly limit is used up." : `GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
        e.status = resetAt != null ? 429 : res.status;
        if (resetAt) e.resetAt = resetAt;
        throw e;
    };
    // A GET that keeps its last good answer (Cloudflare Cache API). GitHub's ETag makes an unchanged file a 304,
    // which doesn't count against the hourly limit. When GitHub fails, the kept copy answers with x-stale: 1.
    const read = async (path, accept) => {
        const cache = cacheBase && globalThis.caches?.default;
        const key = cache && `${cacheBase}/__gh-cache/read/${encodeURIComponent(accept)}/${path}`;
        const kept = cache ? await cache.match(key) : undefined;
        const etag = kept?.headers.get('etag');
        const answer = (r, stale) => { const out = new Response(r.body, r); if (stale) out.headers.set('x-stale', '1'); return out; };
        let res;
        try { res = await api(path, { headers: { accept, ...(etag && { 'if-none-match': etag }) } }); }
        catch (e) { if (kept) return answer(kept, true); throw e; }
        if (res.status === 304 && kept) return answer(kept, false);
        if (!res.ok) { if (kept) return answer(kept, true); await fail(res); }
        if (cache && res.headers.get('etag')) {
            const copy = res.clone();
            const c = new Response(copy.body, copy);
            c.headers.set('cache-control', 'max-age=2592000');
            await cache.put(key, c);
        }
        return res;
    };
    const getRaw = (path) => read(`/contents/${path}`, 'application/vnd.github.raw');
    return {
        async getFile(path) {
            const res = await api(`/contents/${path}`);
            if (!res.ok) await fail(res);
            const j = await res.json();
            // Over 1 MB the JSON `content` comes back empty (encoding "none"); the raw media type still works.
            const text = j.encoding === 'none' ? await (await getRaw(path)).text() : b64ToUtf8(j.content);
            return { text, sha: j.sha };
        },
        getRaw,
        // ISO time of the newest commit that touched a path ('' when none). stale: GitHub failed and this is a kept copy.
        async lastCommitAt(path) {
            const res = await read(`/commits?path=${encodeURIComponent(path)}&per_page=1`, 'application/vnd.github+json');
            return { at: (await res.json())[0]?.commit.committer.date ?? '', stale: res.headers.has('x-stale') };
        },
        async putFile(path, text, sha, message) {
            const res = await api(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, content: utf8ToB64(text), sha }) });
            if (!res.ok) await fail(res);
        },
        async listActiveRuns() {
            const runs = [];
            for (const status of ['in_progress', 'queued']) {
                const res = await api(`/actions/runs?status=${status}&per_page=10`);
                if (!res.ok) await fail(res);
                runs.push(...(await res.json()).workflow_runs);
            }
            return runs;
        },
        // Newest first, every status: queued, running and finished.
        // The token itself: HTTP status of a cheap repo read, and GitHub's expiry header ('2026-12-31 23:59:59 UTC', absent when it never expires).
        async tokenStatus() {
            const res = await api('');
            const resetAt = rateLimit(res);
            return { status: resetAt != null ? 429 : res.status, expires: res.headers.get('github-authentication-token-expiration'), ...(resetAt && { resetAt }) };
        },
        async listRecentRuns() {
            const res = await api('/actions/runs?per_page=100');
            if (!res.ok) await fail(res);
            return (await res.json()).workflow_runs;
        },
        async getRun(runId) {
            const res = await api(`/actions/runs/${runId}`);
            if (!res.ok) await fail(res);
            return res.json();
        },
        async listJobs(runId) {
            const res = await api(`/actions/runs/${runId}/jobs?per_page=20`);
            if (!res.ok) await fail(res);
            return (await res.json()).jobs;
        },
        async listDir(path) {
            const res = await api(`/contents/${path}`);
            if (res.status === 404) return [];
            if (!res.ok) await fail(res);
            return res.json();
        },
        async dispatch(workflow, inputs) {
            const res = await api(`/actions/workflows/${workflow}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs, return_run_details: true }) });
            if (!res.ok) await fail(res);
            // The run already started, so a failed note must not fail the action.
            if (onDispatch && res.status === 200) await onDispatch(workflow, inputs, await res.json()).catch(() => {});
        },
    };
}
