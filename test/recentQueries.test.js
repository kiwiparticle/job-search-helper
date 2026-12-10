import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recentQueries } from '../lib/run.js';

const report = (repo, run, model, md) => {
    mkdirSync(join(repo, 'runs', run, model), { recursive: true });
    writeFileSync(join(repo, 'runs', run, model, 'report.md'), md);
};

test('recentQueries reads the Queries section of the last runs of the same workflow', () => {
    const repo = mkdtempSync(join(tmpdir(), 'rq-'));
    report(repo, '2026-11-01-daily', 'claude', '## Leads\n- x\n\n## Queries\n- senior vue remote\n- staff typescript cad\n\n## Notes\nnot a query\n');
    report(repo, '2026-11-02-daily-101010', 'codex', '## Queries\n1. senior vue remote\n2. greenhouse javascript remote\n');
    report(repo, '2026-11-02-vertical-101010', 'claude', '## Queries\n- vertical only\n');
    report(repo, '2026-11-03-daily', 'claude', '## Leads\nnone\n');
    assert.deepEqual(recentQueries(repo, 'daily'), ['senior vue remote', 'staff typescript cad', 'greenhouse javascript remote']);
    assert.deepEqual(recentQueries(repo, 'daily', 1), []);
    assert.deepEqual(recentQueries(repo, 'tracked'), []);
});

test('vertical runs: each vertical keeps its own query memory, and the schedule rotates to the ones searched longest ago', async () => {
    const { dueVerticals } = await import('../lib/run.js');
    const repo = mkdtempSync(join(tmpdir(), 'rq-'));
    const run = (name, topic, queries) => {
        report(repo, name, 'claude', `## Queries\n${queries.map((q) => `- ${q}`).join('\n')}\n`);
        writeFileSync(join(repo, 'runs', name, 'context.json'), JSON.stringify({ topic }));
    };
    run('2026-12-01-vertical-110000', 'Hospitals;Trades', ['hospital careers']);
    run('2026-12-02-vertical-110000', 'Education', ['k12 vendors']);
    run('2026-12-03-vertical-110000', 'Trades', ['hvac software']);
    assert.deepEqual(recentQueries(repo, 'vertical', 5, ['Hospitals']), ['hospital careers']);
    assert.deepEqual(recentQueries(repo, 'vertical', 5, ['Trades']), ['hospital careers', 'hvac software']);
    assert.deepEqual(recentQueries(repo, 'vertical', 5, ['Animal care']), []);
    const top = ['Education', 'Hospitals', 'Trades', 'Animal care', 'CNC'];
    assert.deepEqual(dueVerticals(repo, top), ['Animal care', 'CNC', 'Hospitals']);
    assert.deepEqual(dueVerticals(repo, top, { count: 2, self: '2026-12-03-vertical-110000' }), ['Animal care', 'CNC']);
    assert.deepEqual(dueVerticals(repo, ['Trades', 'Education'], { count: 1, self: '2026-12-03-vertical-110000' }), ['Trades']);
});
