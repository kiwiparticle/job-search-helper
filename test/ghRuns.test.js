import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { sqliteD1 } from './sqliteD1.js';
import { handleHook, statusFromDb, activityFromDb, noteDispatch, dispatchTitle } from '../functions/lib/ghRuns.js';

const SECRET = 's3cret';
const db = async () => { const d = sqliteD1(); await d.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')); return d; };
const send = (d, event, payload, sig) => {
    const body = JSON.stringify(payload);
    return handleHook(new Request('https://x/api/github-hook', { method: 'POST', body, headers: {
        'x-github-event': event, 'x-hub-signature-256': sig ?? `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    } }), { db: d, secret: SECRET });
};
const now = () => new Date().toISOString();
// As GitHub sends it: a run's `name` is its run-name, and only `path` names the workflow.
const run = (id, status, { workflow = 'search', ...extra } = {}) => ({ workflow: { name: workflow }, workflow_run: { id, name: `${workflow} run ${id}`, path: `.github/workflows/${workflow}.yml`, display_title: `search tracked ${id}`, status, conclusion: null, created_at: now(), run_started_at: now(), updated_at: now(), html_url: `https://gh/${id}`, ...extra } });

test('hook: bad or missing signature is refused and writes nothing', async () => {
    const d = await db();
    assert.equal((await send(d, 'workflow_run', run(1, 'queued'), 'sha256=00')).status, 401);
    assert.equal((await handleHook(new Request('https://x', { method: 'POST', body: '{}' }), { db: d, secret: '' })).status, 404);
    assert.deepEqual((await (await activityFromDb({ db: d })).json()).runs, []);
});

test('hook: runs and their step show on Status until completed; Activity keeps them', async () => {
    const d = await db();
    await send(d, 'workflow_run', run(1, 'queued'));
    await send(d, 'workflow_run', run(1, 'in_progress'));
    await send(d, 'workflow_job', { workflow_job: { run_id: 1, name: 'search (claude)', status: 'in_progress', started_at: now() } });
    let status = (await (await statusFromDb({ db: d })).json()).runs;
    assert.deepEqual(status.map((r) => [r.title, r.status, r.step]), [['search tracked 1', 'in_progress', 'search (claude)']]);
    // An older run event arriving late changes nothing.
    await send(d, 'workflow_run', run(1, 'queued', { updated_at: '2000-01-01T00:00:00Z' }));
    assert.equal((await (await statusFromDb({ db: d })).json()).runs[0].status, 'in_progress');
    await send(d, 'workflow_job', { workflow_job: { run_id: 1, name: 'search (claude)', status: 'completed', completed_at: now() } });
    await send(d, 'workflow_run', run(1, 'completed', { conclusion: 'success', updated_at: new Date(Date.now() + 1000).toISOString() }));
    status = (await (await statusFromDb({ db: d })).json()).runs;
    assert.deepEqual(status, []);
    const activity = (await (await activityFromDb({ db: d })).json()).runs;
    assert.deepEqual(activity.map((r) => [r.id, r.workflow, r.status, r.conclusion, 'step' in r]), [[1, 'search', 'completed', 'success', false]]);
});

test('hook: a successful schedule tick is dropped; an empty table seeds once from GitHub', async () => {
    const d = await db();
    await send(d, 'workflow_run', run(5, 'in_progress', { workflow: 'schedule' }));
    await send(d, 'workflow_run', run(5, 'completed', { workflow: 'schedule', conclusion: 'success', updated_at: new Date(Date.now() + 1000).toISOString() }));
    let calls = 0;
    const gh = { listRecentRuns: async () => { calls++; return [run(7, 'completed', { conclusion: 'failure' }).workflow_run, run(6, 'completed', { workflow: 'schedule', conclusion: 'success' }).workflow_run]; } };
    assert.deepEqual((await (await activityFromDb({ db: d, gh })).json()).runs.map((r) => [r.id, r.workflow]), [[7, 'search']]);
    await activityFromDb({ db: d, gh });
    assert.equal(calls, 1);
});

test('hook: a usage check shows only once it fails, never while running', async () => {
    const d = await db();
    await send(d, 'workflow_run', run(8, 'in_progress', { workflow: 'usage' }));
    await send(d, 'workflow_run', run(9, 'in_progress', { workflow: 'usage' }));
    await send(d, 'workflow_run', run(9, 'completed', { workflow: 'usage', conclusion: 'failure', updated_at: new Date(Date.now() + 1000).toISOString() }));
    const gh = { listRecentRuns: async () => [] };
    assert.deepEqual((await (await activityFromDb({ db: d, gh })).json()).runs.map((r) => [r.id, r.conclusion]), [[9, 'failure']]);
});

test('dispatch: Status names the company while GitHub still titles the run "fill"', async () => {
    const d = await db();
    assert.equal(dispatchTitle('kit-add.yml', { company: 'Acme', role: 'Staff', pieces: 'answers' }), 'piece Acme | Staff | answers');
    assert.equal(dispatchTitle('kit-revise.yml', { company: 'Acme', role: 'Staff' }), 'revise Acme | Staff | resume');
    assert.equal(dispatchTitle('kit-revise.yml', { company: 'Acme', role: 'Staff', piece: 'cover-letter' }), 'revise Acme | Staff | cover-letter');
    assert.equal(dispatchTitle('search.yml', { workflow: 'job', job_company: 'Acme', job_role: 'Staff' }), 'job Acme | Staff');
    assert.equal(dispatchTitle('sweep.yml', {}), null);
    await noteDispatch(d, 'fill.yml', { company: 'Acme', at: 'x' }, { workflow_run_id: 9, html_url: 'https://gh/9' });
    const titles = async () => (await (await activityFromDb({ db: d })).json()).runs.map((r) => [r.title, r.status]);
    assert.deepEqual(await titles(), [['fill Acme', 'queued']]);
    await send(d, 'workflow_run', run(9, 'queued', { workflow: 'fill', display_title: 'fill' }));
    assert.deepEqual(await titles(), [['fill Acme', 'queued']]);
    await send(d, 'workflow_run', run(9, 'in_progress', { workflow: 'fill', display_title: 'fill Acme Corp', updated_at: new Date(Date.now() + 1000).toISOString() }));
    assert.deepEqual(await titles(), [['fill Acme Corp', 'in_progress']]);
});

test('status: a quiet running row whose completed event was lost is checked against GitHub', async () => {
    const d = await db();
    const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    for (const id of [1, 2, 3]) await send(d, 'workflow_run', run(id, 'in_progress', { updated_at: old }));
    await send(d, 'workflow_run', run(4, 'in_progress'));
    const asked = [];
    const gh = { getRun: async (id) => {
        asked.push(id);
        if (id === 1) return run(1, 'completed', { conclusion: 'success' }).workflow_run;
        if (id === 2) return run(2, 'in_progress').workflow_run;
        throw Object.assign(new Error('gone'), { status: 404 });
    } };
    const runs = (await (await statusFromDb({ db: d, gh })).json()).runs;
    assert.deepEqual(asked.sort(), [1, 2, 3]);
    assert.deepEqual(runs.map((r) => r.title), ['search tracked 4', 'search tracked 2']);
    const activity = (await (await activityFromDb({ db: d })).json()).runs;
    const repaired = activity.find((r) => r.id === 1);
    assert.deepEqual([repaired.workflow, repaired.conclusion], ['search', 'success']);
});

test('hook: in the same second, a late in_progress never reopens a completed run', async () => {
    const d = await db(), updated_at = now();
    await send(d, 'workflow_run', run(7, 'completed', { conclusion: 'success', updated_at }));
    await send(d, 'workflow_run', run(7, 'in_progress', { updated_at }));
    assert.deepEqual((await (await statusFromDb({ db: d })).json()).runs, []);
});
