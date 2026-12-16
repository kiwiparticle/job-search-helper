import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { loadAll, writeRows } from '../lib/store.js';
import { sweepBoards } from '../lib/boardSweep.js';
import { sweepPostings } from '../lib/sweepPostings.js';
import { newQueue } from '../lib/newQueue.js';
import { blankCompany } from '../lib/companies.js';
import { run as sweepRun } from '../bin/sweep.js';

const json = (body) => ({ status: 200, headers: new Headers(), json: async () => body });
const board = (...ids) => json({ jobs: ids.map((id) => ({ id, title: `Senior Engineer ${id}`, absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}` })) });
const deps = (ids) => ({ fetchImpl: async (u) => (u.includes('/acme/') ? board(...ids) : { status: 404, headers: new Headers() }), lookup: async () => [{ address: '8.8.8.8' }] });
const acme = () => ({ ...blankCompany('Acme'), stance: 'Watching', jobsUrl: 'https://boards.greenhouse.io/acme' });

async function seeded(postings = []) {
    const db = sqliteD1();
    await applySchema(db);
    await writeRows(db, { companies: [{ id: 'acme', version: null, record: acme() }], postings: postings.map((p) => ({ id: p.id, version: null, record: p })) });
    return db;
}

test('sweep saves new roles unjudged, once', async () => {
    const db = await seeded();
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([1, 2]) });
    const rows = await loadAll(db, 'postings');
    assert.deepEqual(rows.map((r) => [r.id, r.record.modelSays, r.record.source]), [['greenhouse:1', '', 'sweep'], ['greenhouse:2', '', 'sweep']]);
    const same = await sweepRun(db, { now: '2026-11-18T16:00:00Z', ...deps([1, 2, 3]) });
    assert.deepEqual(same.map((c) => [c.id, c.version]), [['greenhouse:3', null]], 'same day: only the new role');
    const next = await sweepRun(db, { now: '2026-11-19T04:00:00Z', ...deps([1, 2, 3]) });
    assert.deepEqual(next.map((c) => c.id).sort(), ['greenhouse:1', 'greenhouse:2', 'greenhouse:3'], 'next day: roles still listed are touched for the prune');
});

test('unjudged roles show in New once triaged, until skipped or judged', async () => {
    const db = await seeded();
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([1, 2]) });
    const companies = (await loadAll(db, 'companies')).map((r) => r.record);
    const postings = (await loadAll(db, 'postings')).map((r) => r.record);
    assert.deepEqual(newQueue(companies, postings), [], 'waiting for title triage');
    for (const p of postings) p.triage = { by: 'claude', at: '2026-11-18T04:05:00Z', keep: true };
    assert.deepEqual(newQueue(companies, postings).map((i) => i.kind), ['unjudged', 'unjudged']);
    postings[0].modelSays = 'pass';
    companies[0].jobs = { 'greenhouse:2': { state: 'skipped', role: 'x', leadKey: postings[1].leadKey, at: '2026-11-18' } };
    assert.deepEqual(newQueue(companies, postings), []);
});

test('judge mode lists unjudged roles again, minus skipped and judged ones', async () => {
    const db = await seeded();
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([1, 2, 3]) });
    const companies = (await loadAll(db, 'companies')).map((r) => r.record);
    const postings = (await loadAll(db, 'postings')).map((r) => r.record);
    postings[0].modelSays = 'pass';
    companies[0].jobs = { 'greenhouse:2': { state: 'skipped', role: 'x', leadKey: postings[1].leadKey, at: '2026-11-18' } };
    const plain = await sweepBoards({ companies, postings }, deps([1, 2, 3]));
    assert.deepEqual(plain[0].roles, []);
    const judge = await sweepBoards({ companies, postings, judge: true }, deps([1, 2, 3]));
    assert.deepEqual(judge[0].roles.map((r) => r.id), ['greenhouse:3']);
});

test('a role already recorded under another id is not added twice', () => {
    const co = acme();
    const old = { id: 'key:abc', companyKey: co.key, leadKey: 'acme::seniorengineer1', wasLead: true, modelSays: 'lead', lastRun: '2026-11-01' };
    const results = [{ company: 'Acme', status: 'ok', roles: [{ id: 'greenhouse:1', title: 'Senior Engineer 1', url: 'https://boards.greenhouse.io/acme/jobs/1' }], seen: ['greenhouse:1'] }];
    assert.deepEqual(sweepPostings({ companies: [co], postings: [old], results, run: '2026-11-18-sweep-0400' }), []);
});

test('sweepOff company: not swept, existing roles hidden from New', async () => {
    const db = await seeded();
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([1]) });
    const companies = (await loadAll(db, 'companies')).map((r) => r.record);
    const postings = (await loadAll(db, 'postings')).map((r) => r.record);
    companies[0].sweepOff = true;
    assert.deepEqual(newQueue(companies, postings), []);
    const results = await sweepBoards({ companies, postings }, deps([1, 2]));
    assert.deepEqual(results, []);
});

test('board intake records early title drops and distinguishes failed, empty and unreadable pages', async () => {
    const fetchImpl = async (u) => u.includes('/acme/') ? json({ jobs: [
        { id: 1, title: 'Programmer/Analyst III' },
        { id: 2, title: 'Sales Manager' },
        { id: 3, title: 'Junior Developer' },
    ] }) : u.includes('/empty/') ? json({ jobs: [] }) : { status: 500, headers: new Headers() };
    const companies = [acme(), { ...acme(), name: 'Empty', key: 'empty', jobsUrl: 'https://boards.greenhouse.io/empty' }, { ...acme(), name: 'Dead', key: 'dead', jobsUrl: 'https://boards.greenhouse.io/dead' }];
    const got = await sweepBoards({ companies, postings: [] }, { fetchImpl, lookup: deps([]).lookup });
    assert.deepEqual(got.map((r) => r.intake.sources[0].status), ['completed', 'completed', 'failed']);
    assert.deepEqual(got[0].roles.map((r) => r.title), ['Programmer/Analyst III']);
    assert.equal(got[0].intake.counts.rejected, 2);
    assert.equal(got[0].intake.counts.received, 3);
    assert.equal(got[0].intake.rejected[0].title, 'Sales Manager');
});

test('finished sweep preserves intake audit and honest source failure counts', async () => {
    const db = await seeded();
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([]), filter: null, feeds: { Empty: async () => [], Dead: async () => { throw Error('offline'); }, Noise: async () => [{ id: 'noise', company: 'Noise', title: 'Sales Manager', url: 'https://x.test/noise' }] } });
    const finished = await db.prepare('SELECT result FROM finished_runs').first();
    const result = JSON.parse(finished.result);
    assert.equal(result.intake.counts.failed, 1);
    assert.equal(result.intake.counts.rejected, 1);
    assert.match(result.summary, /1 failed/);
    assert.match(result.summary, /1 rejected/);
    assert.equal((await loadAll(db, 'companies')).length, 1);
});

test('the sweep honours the owner feed switches and records the switched-off feed', async () => {
    const db = await seeded();
    let called = 0;
    const feedConfig = { on: new Set(), off: new Set(['Quiet']), words: null, aiBoards: null };
    await sweepRun(db, { now: '2026-11-18T04:00:00Z', ...deps([]), filter: null, feedConfig, feeds: { Quiet: async () => { called++; return []; } } });
    const result = JSON.parse((await db.prepare('SELECT result FROM finished_runs').first()).result);
    assert.equal(called, 0);
    assert.deepEqual(result.intake.sources.filter((s) => s.kind === 'feed').map((s) => [s.name, s.status]), [['Quiet', 'off']]);
});
