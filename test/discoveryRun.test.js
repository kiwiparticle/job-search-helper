import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { prepareRun, finishRun } from '../lib/run.js';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const at = '2026-12-10T10:00:00Z';
async function setup(t) {
    const root = mkdtempSync(join(tmpdir(), 'discovery-run-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'data'));
    const db = sqliteD1();
    await applySchema(db);
    return { root, db };
}
function output(dir, coverage) {
    for (const model of ['claude', 'codex']) {
        mkdirSync(join(dir, model), { recursive: true });
        for (const [file, value] of Object.entries({ 'status.txt': model === 'claude' ? 'ok' : 'failed', 'candidates.json': '[]', 'ledger-patch.json': '[]', 'coverage.json': JSON.stringify(coverage) })) writeFileSync(join(dir, model, file), value);
    }
}

test('culture finish preserves partial next steps, retries them first, and completes only assigned sources', async t => {
    const { root, db } = await setup(t);
    writeFileSync(join(root, 'data/sources.json'), JSON.stringify([{ name: 'A' }, { name: 'B' }, { name: 'C' }]));
    writeFileSync(join(root, 'data/search.json'), JSON.stringify({ maxQueries: 6, maxCandidates: 4, sourcesPerRun: 2 }));
    const dir = join(root, 'runs/2026-12-10-culture-100000');
    await prepareRun(db, root, dir, 'culture', '2026-12-10', at);
    const ctx = json(join(dir, 'context.json'));
    assert.deepEqual(ctx.sources.map(s => s.name), ['A', 'B']);
    assert.equal(ctx.discovery.budget.maxQueries, 6);
    output(dir, [{ assignment: 'source:A', status: 'completed' }, { assignment: 'source:B', status: 'partial', continuation: 'Continue page 2', queries: 3 }, { assignment: 'source:Fake', status: 'completed' }]);
    const report = await finishRun(db, root, dir, at);
    assert.deepEqual(report.sourcesChecked, ['A']);
    assert.equal(report.discovery.counts.partial, 1);
    assert.equal(report.discovery.coverage[1].reports.length, 1);
    assert.match(readFileSync(join(dir, 'report.md'), 'utf8'), /Continue page 2/);
    const next = join(root, 'runs/2026-12-11-culture-100000');
    await prepareRun(db, root, next, 'culture', '2026-12-11', '2026-12-11T10:00:00Z');
    const resumed = json(join(next, 'context.json'));
    assert.equal(resumed.discovery.assignments[0].name, 'B');
    assert.equal(resumed.discovery.assignments[0].continuation, 'Continue page 2');
    assert.equal(resumed.discovery.assignments[1].name, 'C');
});

test('scheduled vertical resumes interrupted work instead of treating setup as completion', async t => {
    const { root, db } = await setup(t);
    writeFileSync(join(root, 'data/verticals.json'), JSON.stringify([{ name: 'Education', group: 'Top' }, { name: 'Arts', group: 'Top' }]));
    const dir = join(root, 'runs/2026-12-10-vertical-100000');
    await prepareRun(db, root, dir, 'vertical', '2026-12-10', at);
    assert.equal(json(join(dir, 'context.json')).topic, 'Education');
    const next = join(root, 'runs/2026-12-11-vertical-100000');
    await prepareRun(db, root, next, 'vertical', '2026-12-11', '2026-12-11T10:00:00Z');
    assert.equal(json(join(next, 'context.json')).topic, 'Education');
    output(next, [{ assignment: 'vertical:Education', status: 'completed' }]);
    await finishRun(db, root, next, '2026-12-11T11:00:00Z');
    const after = join(root, 'runs/2026-12-12-vertical-100000');
    await prepareRun(db, root, after, 'vertical', '2026-12-12', '2026-12-12T10:00:00Z');
    assert.equal(json(join(after, 'context.json')).topic, 'Arts');
});

test('partial scheduled vertical retries within its group and preserves explicit owner topics', async t => {
    const { root, db } = await setup(t);
    writeFileSync(join(root, 'data/verticals.json'), JSON.stringify([
        { name: 'Education', group: 'Top' }, { name: 'Arts', group: 'Top' },
        { name: 'Museums', group: 'Preferred' }, { name: 'Libraries', group: 'Preferred' },
    ]));
    const dir = join(root, 'runs/2026-12-10-vertical-100000');
    await prepareRun(db, root, dir, 'vertical', '2026-12-10', at);
    output(dir, [{ assignment: 'vertical:Education', status: 'partial', continuation: 'Continue education page 2' }]);
    await finishRun(db, root, dir, '2026-12-10T11:00:00Z');
    const next = join(root, 'runs/2026-12-11-vertical-100000');
    await prepareRun(db, root, next, 'vertical', '2026-12-11', '2026-12-11T10:00:00Z');
    assert.equal(json(join(next, 'context.json')).topic, 'Education');
    assert.equal(json(join(next, 'context.json')).discovery.assignments[0].continuation, 'Continue education page 2');

    const preferred = join(root, 'runs/2026-12-11-vertical-110000');
    await prepareRun(db, root, preferred, 'vertical', '2026-12-11', '2026-12-11T11:00:00Z', { topic: '@Preferred' });
    const preferredCtx = json(join(preferred, 'context.json'));
    assert.equal(preferredCtx.topic, 'Museums');
    assert.deepEqual(preferredCtx.discovery.assignments.map(a => a.name), ['Museums']);
    // Preferred work is interrupted. Both groups now have unfinished work.
    const top = join(root, 'runs/2026-12-12-vertical-100000');
    await prepareRun(db, root, top, 'vertical', '2026-12-12', '2026-12-12T10:00:00Z');
    assert.equal(json(join(top, 'context.json')).topic, 'Education');
    const preferredNext = join(root, 'runs/2026-12-12-vertical-110000');
    await prepareRun(db, root, preferredNext, 'vertical', '2026-12-12', '2026-12-12T11:00:00Z', { topic: '@Preferred' });
    assert.equal(json(join(preferredNext, 'context.json')).topic, 'Museums');
    const explicit = join(root, 'runs/2026-12-12-vertical-120000');
    await prepareRun(db, root, explicit, 'vertical', '2026-12-12', '2026-12-12T12:00:00Z', { topic: 'Arts' });
    assert.deepEqual(json(join(explicit, 'context.json')).discovery.assignments.map(a => a.name), ['Arts']);
});
