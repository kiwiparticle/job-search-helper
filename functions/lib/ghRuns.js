// GitHub Actions runs, kept in D1 (`gh_runs`) from the repo webhook, so Status and the bar never poll GitHub.
// POST /api/github-hook (functions/api/github-hook.js) is the only route without Access: it checks GitHub's
// HMAC signature against GITHUB_WEBHOOK_SECRET instead. Events: workflow_run (the run) and workflow_job (its step).
// Not versioned rows: a mirror of GitHub, so it skips writeRows.
import { scriptSummaries } from '../../lib/store.js';

const KEEP = 300;
// ponytail: a run whose completed event never arrived stops counting as running after this; GitHub's
// Recent Deliveries page can redeliver it.
const STALE_MS = 12 * 3600 * 1000;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function signatureOk(secret, body, header) {
    if (!secret || !header?.startsWith('sha256=')) return false;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const want = `sha256=${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))}`;
    if (want.length !== header.length) return false;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ header.charCodeAt(i);
    return diff === 0;
}

// The page's ActivityRun shape, from a GitHub run object. REST's `name` is the workflow ("search"); a webhook's
// is the run name, so the webhook passes its `workflow.name`.
const record = (r, workflow = r.name) => ({
    id: r.id, workflow, title: r.display_title, status: r.status, conclusion: r.conclusion,
    createdAt: r.created_at, startedAt: r.run_started_at, updatedAt: r.updated_at, url: r.html_url,
});

// Upsert keeps `step`, and an older run event never overwrites a newer one (deliveries can arrive out of order).
const putRun = (db, r, workflow) => db.prepare(`INSERT INTO gh_runs (id, updated, seen, active, data) VALUES (?1, ?2, ?2, ?3, ?4)
    ON CONFLICT(id) DO UPDATE SET data = json_patch(gh_runs.data, excluded.data), updated = excluded.updated,
        seen = max(gh_runs.seen, excluded.seen), active = excluded.active
    WHERE excluded.updated >= gh_runs.updated`).bind(r.id, r.updated_at, r.status === 'completed' ? 0 : 1, JSON.stringify(record(r, workflow)));

export async function handleHook(request, { db, secret }) {
    if (!secret) return new Response('Not found', { status: 404 });
    const body = await request.text();
    if (!(await signatureOk(secret, body, request.headers.get('x-hub-signature-256')))) return new Response('Bad signature', { status: 401 });
    const event = request.headers.get('x-github-event');
    let p;
    try { p = JSON.parse(body); } catch { return new Response('Bad JSON', { status: 400 }); }
    if (event === 'workflow_run' && p.workflow_run) {
        const r = p.workflow_run;
        // The hourly schedule tick only matters when it fails.
        if ((p.workflow?.name ?? r.name) === 'schedule' && r.conclusion === 'success') await db.prepare('DELETE FROM gh_runs WHERE id = ?').bind(r.id).run();
        else await putRun(db, r, p.workflow?.name).run();
        if (r.status === 'completed') await db.prepare('DELETE FROM gh_runs WHERE id < (SELECT id FROM gh_runs ORDER BY id DESC LIMIT 1 OFFSET ?)').bind(KEEP).run();
    } else if (event === 'workflow_job' && p.workflow_job) {
        const j = p.workflow_job;
        const at = j.completed_at ?? j.started_at ?? j.created_at ?? new Date().toISOString();
        if (j.status === 'in_progress') await db.prepare(`UPDATE gh_runs SET data = json_set(data, '$.step', ?), seen = max(seen, ?) WHERE id = ?`).bind(j.name, at, j.run_id).run();
        else if (j.status === 'completed') await db.prepare(`UPDATE gh_runs SET data = json_remove(data, '$.step'), seen = max(seen, ?) WHERE id = ? AND json_extract(data, '$.step') = ?`).bind(at, j.run_id, j.name).run();
    }
    return new Response('ok');
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// What's running now: the /api/status shape.
export async function statusFromDb({ db }) {
    const since = new Date(Date.now() - STALE_MS).toISOString();
    const { results } = await db.prepare('SELECT data FROM gh_runs WHERE active = 1 AND seen > ? ORDER BY id DESC LIMIT 20').bind(since).all();
    const runs = results.map(({ data }) => JSON.parse(data)).map((r) => ({ workflow: r.workflow, title: r.title, status: r.status, startedAt: r.startedAt, step: r.step ?? null, url: r.url }));
    return json(200, { runs });
}

// Recent runs: the /api/activity shape. An empty table (just set up) is filled once from GitHub.
export async function activityFromDb({ db, gh }) {
    let { results } = await db.prepare('SELECT data FROM gh_runs ORDER BY id DESC LIMIT 100').all();
    if (!results.length && gh) {
        try {
            const seed = (await gh.listRecentRuns()).filter((r) => !(r.name === 'schedule' && r.conclusion === 'success'));
            if (seed.length) await db.batch(seed.map((r) => putRun(db, r)));
            ({ results } = await db.prepare('SELECT data FROM gh_runs ORDER BY id DESC LIMIT 100').all());
        } catch (e) {
            return json(502, { error: e.message });
        }
    }
    const summaries = await scriptSummaries(db).catch(() => new Map());
    const runs = results.map(({ data }) => {
        const { step: _step, ...r } = JSON.parse(data);
        return summaries.has(r.id) ? { ...r, summary: summaries.get(r.id) } : r;
    });
    return json(200, { runs });
}
