import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rekeyPlan } from '../lib/rekey.js';
import { fnv1a } from '../lib/postingId.js';

const co = (id, name, extra = {}) => ({ id, version: 3, record: { key: id, name, jobs: {}, applications: [], ...extra } });
const post = (id, companyKey, leadKey) => ({ id, version: 2, record: { id, companyKey, leadKey, role: 'SWE' } });

test('moves a company, its job states and its postings to the new key', () => {
    const oldId = `key:${fnv1a('tamarack::swe')}`, newId = `key:${fnv1a('tamaracksoftware::swe')}`;
    const companies = [co('tamarack', 'Tamarack Software', {
        jobs: { [oldId]: { state: 'saved', leadKey: 'tamarack::swe' }, 'greenhouse:1': { state: 'skipped', leadKey: 'tamarack::staff' } },
        applications: [{ id: 'mig:tamarack:1', leadKey: 'tamarack::swe', postingId: oldId }],
    }), co('acme', 'Acme, Inc.')];
    const postings = [post(oldId, 'tamarack', 'tamarack::swe'), post('greenhouse:1', 'tamarack', 'tamarack::staff'), post('greenhouse:2', 'acme', 'acme::swe')];
    const [g, ...rest] = rekeyPlan(companies, postings);
    assert.equal(rest.length, 0);
    assert.deepEqual([g.from, g.to, g.clash], ['tamarack', 'tamaracksoftware', '']);
    const rec = g.companies[1].record;
    assert.deepEqual([g.companies[0].record, rec.key], [null, 'tamaracksoftware']);
    assert.deepEqual(Object.keys(rec.jobs).sort(), ['greenhouse:1', newId].sort());
    assert.equal(rec.jobs[newId].leadKey, 'tamaracksoftware::swe');
    assert.deepEqual(rec.applications[0], { id: 'mig:tamarack:1', leadKey: 'tamaracksoftware::swe', postingId: newId });
    assert.deepEqual(g.postings.map((p) => [p.id, p.version, p.record?.leadKey ?? null]), [
        [oldId, 2, null],
        [newId, null, 'tamaracksoftware::swe'],
        ['greenhouse:1', 2, 'tamaracksoftware::staff'],
    ]);
    assert.equal(g.postings[1].record.id, newId);
});

test('a taken key is a clash, not a write', () => {
    const [g] = rekeyPlan([co('acme', 'Acme Technologies'), co('acmetechnologies', 'Acme Technologies')], []);
    assert.match(g.clash, /acmetechnologies is taken/);
});

test('rekeyStatements moves kits, their files, follow-ups and the thread; refuses a taken key', async () => {
    const { sqliteD1, applySchema } = await import('./sqliteD1.js');
    const { rekeyClash, rekeyStatements } = await import('../lib/rekey.js');
    const db = sqliteD1();
    await applySchema(db);
    const kit = (key, ck) => db.prepare("INSERT INTO kits (key, company_key, company, role, updated_at, version) VALUES (?, ?, 'Acme Health', 'SWE', 't', 1)").bind(key, ck);
    await db.batch([
        kit('acme-swe', 'acme'), kit('acmeco-swe', 'acmeco'),
        db.prepare("INSERT INTO kit_files (kit_key, name, body, at) VALUES ('acme-swe', 'draft-1.md', 'x', 't')"),
        db.prepare("INSERT INTO followups (id, n, body, at) VALUES ('acme-swe-1a2b', 1, 'hi', 't')"),
        db.prepare("INSERT INTO ask_threads (thread, company) VALUES ('acme', 'Acme Health')"),
        db.prepare("INSERT INTO ask_messages (thread, n, by, at, text) VALUES ('acme', 1, 'owner', 't', 'q')"),
    ]);
    assert.equal(await rekeyClash(db, 'acme', 'acmehealth'), '');
    await db.batch(rekeyStatements(db, 'acme', 'acmehealth'));
    const col = async (sql) => (await db.prepare(sql).all()).results.map((r) => Object.values(r).join('|'));
    assert.deepEqual(await col('SELECT key, company_key FROM kits ORDER BY key'), ['acmeco-swe|acmeco', 'acmehealth-swe|acmehealth']);
    assert.deepEqual(await col('SELECT kit_key, name FROM kit_files'), ['acmehealth-swe|draft-1.md']);
    assert.deepEqual(await col('SELECT id FROM followups'), ['acmehealth-swe-1a2b']);
    assert.deepEqual(await col('SELECT thread FROM ask_threads'), ['acmehealth']);
    assert.deepEqual(await col('SELECT thread FROM ask_messages'), ['acmehealth']);

    // Back the other way: every target is now taken by the rows just moved.
    await db.batch([kit('acme-swe', 'acme'), db.prepare("INSERT INTO ask_threads (thread, company) VALUES ('acme', 'Acme')")]);
    assert.match(await rekeyClash(db, 'acmehealth', 'acme'), /acme-swe/);
    await db.prepare("DELETE FROM kits WHERE key = 'acme-swe'").run();
    assert.match(await rekeyClash(db, 'acmehealth', 'acme'), /thread acme/);
});
