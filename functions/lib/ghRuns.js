// GitHub Actions runs, kept in D1 (`gh_runs`) from the repo webhook, so Status and the bar never poll GitHub.
// POST /api/github-hook (functions/api/github-hook.js) is the only route without Access: it checks GitHub's
// HMAC signature against GITHUB_WEBHOOK_SECRET instead. Events: workflow_run (the run) and workflow_job (its step).
// Not versioned rows: a mirror of GitHub, so it skips writeRows.
import { scriptSummaries } from '../../lib/store.js';

const KEEP = 300;
// A run whose completed event never arrived stops counting as running after this, if GitHub can't be asked.
const STALE_MS = 12 * 3600 * 1000;
// GitHub doesn't retry a failed webhook delivery, so a running row with no event this long is checked against GitHub.
const QUIET_MS = 10 * 60 * 1000;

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

// A GitHub run's `name` is its run-name ("tidy answers"), so the workflow comes from its file; every file here is named after its workflow.
export const workflowOf = (r) => /([\w-]+)\.ya?ml/.exec(r.path ?? '')?.[1] ?? r.name;

// The page's ActivityRun shape, from a GitHub run object.
export const record = (r, workflow = workflowOf(r)) => ({
    id: r.id, workflow, title: r.display_title, status: r.status, conclusion: r.conclusion,
    createdAt: r.created_at, startedAt: r.run_started_at, updatedAt: r.updated_at, url: r.html_url,
});

// Upsert keeps `step`, and an older run event never overwrites a newer one (deliveries can arrive out of order;
// in the same second, completed wins).
// Until GitHub works out a run's run-name it titles the run with the bare workflow name ("fill"); then the
// title noted at dispatch ("fill Acme") stays.
const putRun = (db, r, workflow) => db.prepare(`INSERT INTO gh_runs (id, updated, seen, active, data) VALUES (?1, ?2, ?2, ?3, ?4)
    ON CONFLICT(id) DO UPDATE SET data = json_set(json_patch(gh_runs.data, excluded.data), '$.title',
            CASE WHEN json_extract(excluded.data, '$.title') = json_extract(excluded.data, '$.workflow') THEN coalesce(json_extract(gh_runs.data, '$.title'), json_extract(excluded.data, '$.title'))
            ELSE json_extract(excluded.data, '$.title') END),
        updated = excluded.updated,
        seen = max(gh_runs.seen, excluded.seen), active = excluded.active
    WHERE excluded.updated > gh_runs.updated OR (excluded.updated = gh_runs.updated AND excluded.active <= gh_runs.active)`).bind(r.id, r.updated_at, r.status === 'completed' ? 0 : 1, JSON.stringify(record(r, workflow)));

// The run-name a dispatch will get, for the workflows about one company (and role). Mirrors their `run-name:`.
const PREFIX = { 'fill.yml': 'fill', 'ask.yml': 'ask', 'kit.yml': 'kit', 'kit-review.yml': 'review', 'kit-revise.yml': 'revise', 'kit-add.yml': 'piece', 'followup.yml': 'followup' };
export function dispatchTitle(workflow, i) {
    if (workflow === 'search.yml' && i.workflow === 'job') return `job ${i.job_company} | ${i.job_role}`;
    const p = PREFIX[workflow];
    const piece = workflow === 'kit-revise.yml' ? i.piece || 'resume' : workflow === 'kit-add.yml' ? i.pieces : '';
    return p && i.company ? `${p} ${i.company}${i.role ? ` | ${i.role}` : ''}${piece ? ` | ${piece}` : ''}` : null;
}

// A row for a run just dispatched, so Status names its company while GitHub still calls it "fill".
// `updated` is empty, so every webhook event for the run replaces the rest.
export async function noteDispatch(db, workflow, inputs, run) {
    const title = dispatchTitle(workflow, inputs);
    if (!title || !run?.workflow_run_id) return;
    const at = new Date().toISOString();
    const data = { id: run.workflow_run_id, workflow: workflow.replace(/\.yml$/, ''), title, status: 'queued', conclusion: null, createdAt: at, updatedAt: at, url: run.html_url };
    await db.prepare(`INSERT INTO gh_runs (id, updated, seen, active, data) VALUES (?1, '', ?2, 1, ?3)
        ON CONFLICT(id) DO UPDATE SET data = json_set(gh_runs.data, '$.title', ?4)`).bind(data.id, at, JSON.stringify(data), title).run();
}

const QUIET = ['schedule', 'usage'];

export async function handleHook(request, { db, secret }) {
    if (!secret) return new Response('Not found', { status: 404 });
    const body = await request.text();
    if (!(await signatureOk(secret, body, request.headers.get('x-hub-signature-256')))) return new Response('Bad signature', { status: 401 });
    const event = request.headers.get('x-github-event');
    let p;
    try { p = JSON.parse(body); } catch { return new Response('Bad JSON', { status: 400 }); }
    if (event === 'workflow_run' && p.workflow_run) {
        const r = p.workflow_run;
        // The schedule tick and the usage check run all day: they only show once they fail.
        const quiet = QUIET.includes(p.workflow?.name ?? workflowOf(r));
        if (quiet && r.conclusion === 'success') await db.prepare('DELETE FROM gh_runs WHERE id = ?').bind(r.id).run();
        else if (!quiet || r.status === 'completed') await putRun(db, r, p.workflow?.name).run();
        // The prune reads ~300 rows; 1 completed run in 20 keeps the table near KEEP for a twentieth of the reads.
        if (r.status === 'completed' && Math.random() < 0.05) await db.prepare('DELETE FROM gh_runs WHERE id < (SELECT id FROM gh_runs ORDER BY id DESC LIMIT 1 OFFSET ?)').bind(KEEP).run();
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
export async function statusFromDb({ db, gh }) {
    const since = new Date(Date.now() - STALE_MS).toISOString();
    const quiet = new Date(Date.now() - QUIET_MS).toISOString();
    const select = () => db.prepare('SELECT seen, data FROM gh_runs WHERE active = 1 AND seen > ? ORDER BY id DESC LIMIT 20').bind(since).all();
    let { results } = await select();
    // ponytail: one GitHub read per quiet row per poll; a long model step with no job events costs one a minute.
    const lost = gh ? results.filter((r) => r.seen < quiet).map((r) => JSON.parse(r.data).id) : [];
    if (lost.length) {
        await Promise.all(lost.map(async (id) => {
            try {
                const r = await gh.getRun(id);
                if (r.status === 'completed') await putRun(db, r).run();
            } catch (e) {
                if (e.status === 404) await db.prepare('UPDATE gh_runs SET active = 0 WHERE id = ?').bind(id).run();
            }
        }));
        ({ results } = await select());
    }
    const runs = results.map(({ data }) => JSON.parse(data)).map((r) => ({ workflow: r.workflow, title: r.title, status: r.status, startedAt: r.startedAt, step: r.step ?? null, url: r.url }));
    return json(200, { runs });
}

// Recent runs: the /api/activity shape. An empty table (just set up) is filled once from GitHub.
export async function activityFromDb({ db, gh }) {
    let { results } = await db.prepare('SELECT data FROM gh_runs ORDER BY id DESC LIMIT 100').all();
    if (!results.length && gh) {
        try {
            const seed = (await gh.listRecentRuns()).filter((r) => !(QUIET.includes(workflowOf(r)) && (r.status !== 'completed' || r.conclusion === 'success')));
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
