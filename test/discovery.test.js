import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareDiscovery, collectDiscovery, discoveryHistory, discoveryMarkdown, cleanAiBoards } from '../lib/discovery.js';
import { loadFeedConfig } from '../lib/feeds.js';
import { SEARCH_DEFAULTS, normalizeSearchSettings } from '../lib/searchSettings.js';
import { checkedSources } from '../lib/sources.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('defaults and assignment budgets are bounded, including tiny query budgets', () => {
    assert.equal(SEARCH_DEFAULTS.maxCandidates, 20);
    assert.equal(normalizeSearchSettings({ maxCandidates: 999 }).maxCandidates, 20);
    const d = prepareDiscovery({ workflow: 'daily', settings: { maxQueries: 3, maxCandidates: 5 } });
    assert.equal(d.assignments[0].name, 'Niche boards');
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

test('daily niche boards come from the owner list, first in the run', () => {
    const d = prepareDiscovery({ workflow: 'daily', aiBoards: [{ name: 'Acme Jobs', url: 'https://jobs.acme.test' }] });
    assert.equal(d.assignments[0].name, 'Niche boards');
    assert.match(d.assignments[0].how, /Acme Jobs \(https:\/\/jobs\.acme\.test\)/);
    assert.doesNotMatch(d.assignments[0].how, /EdSurge/);
});

test('daily niche boards fall back to the ed-tech boards with no list', () => {
    for (const aiBoards of [null, []]) assert.match(prepareDiscovery({ workflow: 'daily', aiBoards }).assignments[0].how, /EdSurge Jobs/);
});

test('cleanAiBoards drops non-web links and empty names, and keeps 20', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ name: `B${i}`, url: `https://b${i}.test` }));
    assert.equal(cleanAiBoards(many).length, 20);
    assert.deepEqual(cleanAiBoards([{ name: 'Bad', url: 'javascript:x' }, { name: '', url: 'https://x.test' }, { name: 'Ok', url: 'https://ok.test' }, 'junk', null]),
        [{ name: 'Ok', url: 'https://ok.test' }]);
    assert.equal(cleanAiBoards('nope'), null);
});

test('loadFeedConfig cleans aiBoards the same way', () => {
    const dir = mkdtempSync(join(tmpdir(), 'feeds-'));
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data/feeds.json'), JSON.stringify({ aiBoards: [{ name: 'Bad', url: 'ftp://x' }, { name: 'Ok', url: 'https://ok.test' }] }));
    assert.deepEqual(loadFeedConfig(dir).aiBoards, [{ name: 'Ok', url: 'https://ok.test' }]);
});

test("every model's leftovers carry over, even when another model completed the assignment", t => {
    const root = mkdtempSync(join(tmpdir(), 'discovery-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const plan = prepareDiscovery({ workflow: 'vertical', topic: 'Energy' });
    const row = (status, continuation) => ({ status: 'ok', coverage: [{ assignment: 'vertical:Energy', status, continuation }] });
    const discovery = collectDiscovery(plan, { codex: row('partial', 'x'.repeat(600)), gemini: row('completed', 'ignored'), claude: row('partial', 'Open Acme') });
    const expected = `codex: ${'x'.repeat(600)}\nclaude: Open Acme`;
    assert.equal(discovery.coverage[0].status, 'completed');
    assert.equal(discovery.coverage[0].continuation, expected);
    assert.match(discoveryMarkdown(discovery), /- Energy: completed\. Next: codex: x+ claude: Open Acme\n/);

    // Reports saved before leftovers were merged keep them only in `reports`.
    delete discovery.coverage[0].continuation;
    const dir = join(root, 'runs/2026-12-10-vertical-010000');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ workflow: 'vertical', discovery: plan }));
    writeFileSync(join(dir, 'report.json'), JSON.stringify({ discovery }));
    const history = discoveryHistory(root, 'vertical');
    assert.equal(history[0].status, 'completed');
    assert.equal(prepareDiscovery({ workflow: 'vertical', topic: 'Energy', history }).assignments[0].continuation, expected);
});

test('finished work clears the old continuation', () => {
    const plan = prepareDiscovery({ workflow: 'vertical', topic: 'Energy', history: [{ id: 'vertical:Energy', status: 'partial', continuation: 'Old note' }] });
    assert.equal(plan.assignments[0].continuation, 'Old note');
    const done = collectDiscovery(plan, { m: { status: 'ok', coverage: [{ assignment: 'vertical:Energy', status: 'completed' }] } });
    assert.equal(done.coverage[0].continuation, undefined);
});
