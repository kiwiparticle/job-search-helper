import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareDiscovery, collectDiscovery, discoveryHistory } from '../lib/discovery.js';
import { SEARCH_DEFAULTS, normalizeSearchSettings } from '../lib/searchSettings.js';
import { checkedSources } from '../lib/sources.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('defaults and assignment budgets are bounded, including tiny query budgets', () => {
    assert.equal(SEARCH_DEFAULTS.maxCandidates, 20);
    assert.equal(normalizeSearchSettings({ maxCandidates: 999 }).maxCandidates, 20);
    const d = prepareDiscovery({ workflow: 'daily', settings: { maxQueries: 3, maxCandidates: 5 } });
    assert.equal(d.assignments[0].name, 'Ed-tech boards');
    assert.equal(d.assignments.reduce((n, a) => n + a.maxQueries, 0), 3);
    assert.equal(d.budget.maxCandidates, 5);
    assert.ok(d.assignments.every(a => a.maxQueries > 0));
});

test('coverage accepts only assigned ids and successful models; missing and partial remain due', () => {
    const plan = prepareDiscovery({ workflow: 'culture', sources: [{ name: 'A' }, { name: 'B' }] });
    const a = plan.assignments[0];
    const result = collectDiscovery(plan, { ok: { status: 'ok', coverage: [{ assignment: a.id, status: 'partial', continuation: 'x'.repeat(2000), queries: 999 }] }, bad: { status: 'failed', coverage: [{ assignment: a.id, status: 'completed' }] } });
    assert.equal(result.coverage[0].status, 'partial');
    assert.equal(result.coverage[0].continuation.length, 600);
    assert.equal(result.coverage[0].reports[0].queries, 999);
    assert.equal(result.coverage[0].reports[0].budgetExceeded, true);
    assert.equal(result.counts.unfinished, 1);
    assert.deepEqual(checkedSources([{ coverage: [{ source: 'A', status: 'partial' }] }], [{ name: 'A' }]), []);
    const next = prepareDiscovery({ workflow: 'culture', sources: [{ name: 'B' }, { name: 'A' }], history: result.coverage });
    assert.equal(next.assignments[0].name, 'A');
    assert.equal(next.assignments[0].continuation.length, 600);
});

test('newest interrupted context remains unfinished, old reports remain compatible', t => {
    const root = mkdtempSync(join(tmpdir(), 'discovery-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const plan = prepareDiscovery({ workflow: 'daily' });
    for (const n of ['2026-12-09-daily-010000', '2026-12-10-daily-010000']) {
        mkdirSync(join(root, 'runs', n), { recursive: true });
        writeFileSync(join(root, 'runs', n, 'context.json'), JSON.stringify({ workflow: 'daily', discovery: plan }));
    }
    writeFileSync(join(root, 'runs/2026-12-09-daily-010000/report.json'), JSON.stringify({ discovery: collectDiscovery(plan, { m: { status: 'ok', coverage: plan.assignments.map(a => ({ assignment: a.id, status: 'completed' })) } }) }));
    assert.equal(discoveryHistory(root, 'daily')[0].status, 'unfinished');
    assert.deepEqual(discoveryHistory(root, 'culture'), []);
});
