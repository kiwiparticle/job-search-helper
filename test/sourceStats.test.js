import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceOf, sourceStats } from '../lib/sourceStats.js';

const now = '2026-12-16T00:00:00Z';
const post = (id, extra = {}) => ({ id, companyKey: 'acme', leadKey: `acme::${id}`, source: 'sweep', firstRun: '2026-12-10-sweep-0400', ...extra });
const acme = (extra = {}) => ({ key: 'acme', name: 'Acme', jobs: {}, applications: [], ...extra });

test('sourceOf: feed, then a swept board kind, then the run workflow', () => {
    assert.equal(sourceOf({ feed: 'Himalayas', source: 'sweep', id: 'himalayas:1' }), 'Himalayas');
    assert.equal(sourceOf({ source: 'sweep', id: 'ashby:1' }), 'ashby');
    assert.equal(sourceOf({ source: 'run', id: 'greenhouse:9', firstRun: '2026-12-01-daily-110000' }), 'daily');
    assert.equal(sourceOf({ source: 'run', id: 'key:9', firstRun: '2026-12-01-vertical' }), 'vertical');
});

test('sourceOf: owner, application, migration and unreadable runs have no source', () => {
    assert.equal(sourceOf({ source: 'owner', id: 'key:1' }), null);
    assert.equal(sourceOf({ source: 'application', id: 'key:1' }), null);
    assert.equal(sourceOf({ source: 'migration', id: 'key:1', firstRun: '2026-11-01-daily' }), null);
    assert.equal(sourceOf({ source: 'run', id: 'key:1', firstRun: '2026-12-01' }), null);
    assert.equal(sourceOf({ source: 'run', id: 'key:1' }), null);
    assert.equal(sourceOf({ source: 'sweep', id: 'nocolon' }), null);
});

test('sourceStats counts the last 30 days by first run', () => {
    const postings = [post('ashby:1'), post('ashby:2', { firstRun: '2026-11-15-sweep-0400' })];
    assert.deepEqual(sourceStats({ companies: [acme()], postings, now }).map((r) => [r.source, r.found]), [['ashby', 1]]);
});

test('sourceStats: filtered roles are not found; triage keep, best fit, saved and applied count', () => {
    const postings = [
        post('ashby:1', { filteredBy: 8 }),
        post('ashby:2', { triage: { keep: true, fit: 4 }, fit: 3 }),
        post('ashby:3', { recovery: { review: { fit: 5 } } }),
        post('ashby:4', { fit: 2 }),
    ];
    const company = acme({
        jobs: { 'ashby:2': { state: 'saved', leadKey: 'acme::ashby:2' }, 'ashby:4': { state: 'skipped', leadKey: 'acme::ashby:4' } },
        applications: [{ postingId: 'ashby:3', outcome: 'applied' }],
    });
    const [row] = sourceStats({ companies: [company], postings, now });
    assert.deepEqual(row, { source: 'ashby', kind: 'board', lastSweep: null, found: 3, kept: 1, fit4: 2, saved: 1, applied: 1 });
});

test('sourceStats: lastSweep from the newest intake, feeds by status, boards by failures', () => {
    const postings = [post('h1', { feed: 'Himalayas' }), post('greenhouse:1'), post('ashby:1'), post('lever:1', { source: 'run', firstRun: '2026-12-10-daily' })];
    const sources = [
        { name: 'Himalayas', kind: 'feed', status: 'completed' },
        { name: 'Adzuna', kind: 'feed', status: 'skipped' },
        { name: 'A', kind: 'board', board: 'greenhouse', status: 'failed' },
        { name: 'B', kind: 'board', board: 'greenhouse', status: 'failed' },
        ...['C', 'D', 'E'].map((name) => ({ name, kind: 'board', board: 'greenhouse', status: 'completed' })),
        { name: 'F', kind: 'board', board: 'ashby', status: 'completed' },
        { name: 'G', kind: 'board', board: 'icims', status: 'failed' },
    ];
    const rows = sourceStats({ companies: [acme()], postings, intake: { sources }, now });
    const by = Object.fromEntries(rows.map((r) => [r.source, r]));
    assert.equal(by.Himalayas.lastSweep, 'completed');
    assert.equal(by.Himalayas.kind, 'feed');
    assert.equal(by.greenhouse.lastSweep, '2 failed of 5');
    assert.equal(by.ashby.lastSweep, 'completed');
    // A board kind with no postings yet still shows its failures.
    assert.deepEqual([by.icims?.kind, by.icims?.lastSweep, by.icims?.found], ['board', '1 failed of 1', 0]);
    assert.equal(by.daily.lastSweep, null);
    assert.equal(by.daily.kind, 'run');
    // A feed that found nothing still shows, with its status.
    assert.deepEqual(by.Adzuna, { source: 'Adzuna', kind: 'feed', lastSweep: 'skipped', found: 0, kept: 0, fit4: 0, saved: 0, applied: 0 });
});

test('sourceStats sorts by fit 4+, then found', () => {
    const postings = [post('lever:1'), post('lever:2'), post('ashby:1', { fit: 4 }), post('x1', { feed: 'Jobicy' })];
    assert.deepEqual(sourceStats({ companies: [acme()], postings, now }).map((r) => r.source), ['ashby', 'lever', 'Jobicy']);
});

test('sourceStats finds the company through an alias key', () => {
    const postings = [post('ashby:1', { companyKey: 'acmetools' })];
    const company = acme({ aliases: ['Acme Tools'], jobs: { 'ashby:1': { state: 'saved', leadKey: 'x' } } });
    assert.equal(sourceStats({ companies: [company], postings, now })[0].saved, 1);
});
