import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { loadAll, writeRows } from '../lib/store.js';
import { parseCompanies, blankCompany } from '../lib/companies.js';
import { parsePostings, blankPosting } from '../lib/postingsFile.js';
import { exportData } from '../bin/export-data.js';

test('export output parses back to the rows in D1', async () => {
    const db = sqliteD1();
    await applySchema(db);
    const co = { ...blankCompany('Acme'), key: 'acme' };
    const p = blankPosting({ id: 'key:1', companyKey: 'acme', leadKey: 'acme::x', role: 'X', url: '', source: 'run' });
    await writeRows(db, {
        companies: [{ id: 'acme', version: null, record: co }],
        postings: [{ id: 'key:1', version: null, record: p }],
        tune: [{ id: 'tune:t:1', version: null, record: { id: 'tune:t:1', status: 'open' } }],
        finishedRun: { run: 'r1', at: 't', result: { saved: 1 } },
    });
    await db.batch(['a', 'b'].map((text, i) => db.prepare('INSERT INTO history (company_key, n, data) VALUES (?, ?, ?)').bind('acme', i + 1, JSON.stringify({ text }))));
    await db.prepare("INSERT INTO seen (kind, id, at) VALUES ('new', 'key:1', 't')").bind().run();
    const dir = mkdtempSync(join(tmpdir(), 'export-'));
    await exportData(db, dir);
    const read = (f) => readFileSync(join(dir, 'data', f), 'utf8');
    assert.deepEqual(parseCompanies(read('companies.jsonl')), (await loadAll(db, 'companies')).map((r) => r.record));
    assert.deepEqual(parsePostings(read('postings.jsonl')), (await loadAll(db, 'postings')).map((r) => r.record));
    assert.deepEqual(JSON.parse(read('tune.jsonl')).data.status, 'open');
    assert.deepEqual(JSON.parse(read('finished-runs.jsonl')).result, { saved: 1 });
    assert.equal(JSON.parse(read('seen.jsonl')).id, 'key:1');
    assert.deepEqual(read('history.jsonl').trim().split('\n').map((l) => JSON.parse(l).text), ['a', 'b']);
});

test('export writes kits, text kit files, threads, messages, follow-ups and pass reasons', async () => {
    const db = sqliteD1();
    await applySchema(db);
    await db.batch([
        db.prepare(`INSERT INTO kits (key, company_key, company, role, updated_at, version, state) VALUES ('acme-swe', 'acme', 'Acme', 'SWE', 't', 1, '{"asked":["q"]}')`),
        db.prepare("INSERT INTO kit_files (kit_key, name, body, at) VALUES ('acme-swe', 'draft-1.md', 'draft', 't')"),
        db.prepare("INSERT INTO kit_files (kit_key, name, b64, at) VALUES ('acme-swe', 'resume.docx', 'AAAA', 't')"),
        db.prepare("INSERT INTO ask_threads (thread, company) VALUES ('acme', 'Acme')"),
        db.prepare("INSERT INTO ask_messages (thread, n, by, at, text) VALUES ('acme', 1, 'owner', 't', 'q')"),
        db.prepare("INSERT INTO followups (id, n, body, at) VALUES ('acme-swe', 1, 'hi', 't')"),
        db.prepare("INSERT INTO pass_reasons (posting_id, run, reason, at) VALUES ('p1', 'r1', 'too junior', 't')"),
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'export-'));
    await exportData(db, dir);
    const rows = (f) => readFileSync(join(dir, 'data', f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(rows('kits.jsonl').map((r) => [r.key, r.state]), [['acme-swe', { asked: ['q'] }]]);
    assert.deepEqual(rows('kit-files.jsonl'), [{ kit_key: 'acme-swe', name: 'draft-1.md', body: 'draft', at: 't' }]);
    assert.deepEqual(rows('ask-threads.jsonl'), [{ thread: 'acme', company: 'Acme' }]);
    assert.deepEqual(rows('ask-messages.jsonl').map((r) => r.text), ['q']);
    assert.deepEqual(rows('followups.jsonl').map((r) => r.body), ['hi']);
    assert.deepEqual(rows('pass-reasons.jsonl').map((r) => r.reason), ['too junior']);
});
