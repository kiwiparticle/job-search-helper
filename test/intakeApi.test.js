import test from 'node:test';
import assert from 'node:assert/strict';
import { handleIntake } from '../functions/lib/intake.js';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { writeRows } from '../lib/store.js';

test('intake returns recent sweep audits, ignores legacy records, and reports older rows remaining', async () => {
    const db = sqliteD1();
    await applySchema(db);
    for (let i = 1; i <= 7; i++) await writeRows(db, { finishedRun: { run: `sweep:2026-12-${String(i).padStart(2, '0')}`, at: `2026-12-${String(i).padStart(2, '0')}`, result: i === 7 ? { summary: 'legacy' } : { intake: { sources: [{ name: 'Example', status: 'failed', received: 0 }], rejected: [{ company: 'Acme', title: 'Analyst', url: 'https://example.com/job', source: 'Example', reason: 'title' }], counts: { failed: 1 }, truncated: false } } } });
    const response = await handleIntake({ db });
    assert.equal(response.status, 200);
    const out = await response.json();
    assert.equal(out.runs.length, 4);
    assert.equal(out.runs[0].at, '2026-12-06');
    assert.equal(out.runs[0].intake.sources[0].status, 'failed');
    assert.equal(out.runs[0].intake.rejected[0].title, 'Analyst');
    assert.equal(out.more, true);
});

test('intake makes database failures visible', async () => {
    const response = await handleIntake({ db: { prepare() { throw new Error('offline'); } } });
    assert.equal(response.status, 502);
});
