import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { exportKit, saveKit, listKits, getKit, getKitFile, findKitByPosting } from '../lib/kits.js';

async function fresh() {
    const db = sqliteD1();
    await applySchema(db);
    return db;
}
const tmp = () => join(mkdtempSync(join(tmpdir(), 'kits-')), 'kit');
const stale = { stale: true, status: 409 };
const KEY = 'acme-staff-engineer';
const meta = { company: 'Acme Inc', role: 'Staff Engineer', url: 'https://acme.example/job', pieces: 'resume,cover-letter', drafter: 'claude', postingId: 'p1', startedAt: '2026-12-01T00:00:00Z' };
const docx = Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256);

// A kit folder as a kit run's finish leaves it.
function folder(files, { kit, meta: m = meta } = {}) {
    const dir = tmp();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(m, null, 2) + '\n');
    if (kit) writeFileSync(join(dir, 'kit.json'), JSON.stringify(kit, null, 2) + '\n');
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    return dir;
}
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const names = async (db, key = KEY) => (await getKit(db, key)).files.map((f) => f.name);

test('export of unknown key: empty dir, version null', async () => {
    const db = await fresh();
    const dir = tmp();
    assert.deepEqual(await exportKit(db, 'nope', dir), { version: null });
    assert.deepEqual(readdirSync(dir), []);
    assert.deepEqual(json(`${dir}.export.json`), { version: null, files: {} });
});

test('save new kit then export round-trips meta, kit.json, md and docx bytes', async () => {
    const db = await fresh();
    const kit = { reviewer: 'codex', rounds: 1, asked: [] };
    const src = folder({ 'draft-1.md': '# Draft\n', 'posting.md': 'posting', 'resume.docx': docx, '.hidden': 'x' }, { kit });
    await saveKit(db, KEY, src, { now: '2026-12-02T00:00:00Z' });
    const out = tmp();
    assert.deepEqual(await exportKit(db, KEY, out), { version: 1 });
    assert.deepEqual(readdirSync(out).sort(), ['draft-1.md', 'kit.json', 'meta.json', 'posting.md', 'resume.docx']);
    assert.deepEqual(json(join(out, 'meta.json')), meta);
    assert.deepEqual(json(join(out, 'kit.json')), kit);
    assert.equal(readFileSync(join(out, 'draft-1.md'), 'utf8'), '# Draft\n');
    assert.deepEqual(new Uint8Array(readFileSync(join(out, 'resume.docx'))), docx);
    assert.deepEqual(Object.keys(json(`${out}.export.json`).files).sort(), ['draft-1.md', 'posting.md', 'resume.docx']);
    assert.deepEqual((await getKitFile(db, KEY, 'resume.docx')).bytes, docx);
    assert.deepEqual(await getKitFile(db, KEY, 'posting.md'), { body: 'posting' });
    assert.equal(await getKitFile(db, KEY, 'nope.md'), null);
});

test('meta.json omits empty columns', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({}, { meta: { company: 'Acme', role: 'Eng', url: '' } }), { now: 't1' });
    const out = tmp();
    await exportKit(db, KEY, out);
    assert.deepEqual(json(join(out, 'meta.json')), { company: 'Acme', role: 'Eng' });
    assert.deepEqual(readdirSync(out), ['meta.json']); // state {} writes no kit.json
});

test('save writes only changed files', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({ 'draft-1.md': 'one', 'posting.md': 'posting' }), { now: 't1' });
    const dir = tmp();
    await exportKit(db, KEY, dir);
    writeFileSync(join(dir, 'draft-1.md'), 'one, edited');
    await saveKit(db, KEY, dir, { now: 't2' });
    const { kit, files } = await getKit(db, KEY);
    assert.deepEqual(files, [{ name: 'draft-1.md', at: 't2' }, { name: 'posting.md', at: 't1' }]);
    assert.equal(kit.updatedAt, 't2');
    assert.deepEqual(await getKitFile(db, KEY, 'draft-1.md'), { body: 'one, edited' });
});

test('two saves from one export: second gets 75, redo lands both', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({ 'draft-1.md': 'd1', 'cover-letter-1.md': 'c1' }, { kit: { asked: [] } }), { now: 't1' });
    const a = tmp();
    const b = tmp();
    await exportKit(db, KEY, a);
    await exportKit(db, KEY, b);
    writeFileSync(join(a, 'draft-2.md'), 'd2');
    writeFileSync(join(a, 'kit.json'), JSON.stringify({ asked: ['qa'] }));
    await saveKit(db, KEY, a, { now: 't2' });
    writeFileSync(join(b, 'cover-letter-2.md'), 'c2');
    writeFileSync(join(b, 'kit.json'), JSON.stringify({ asked: ['qb'] }));
    await assert.rejects(saveKit(db, KEY, b, { now: 't3' }), stale);
    assert.deepEqual(await names(db), ['cover-letter-1.md', 'draft-1.md', 'draft-2.md']);
    // The redo: export again, reapply on top, save.
    rmSync(b, { recursive: true });
    await exportKit(db, KEY, b);
    writeFileSync(join(b, 'cover-letter-2.md'), 'c2');
    const state = json(join(b, 'kit.json'));
    writeFileSync(join(b, 'kit.json'), JSON.stringify({ asked: [...state.asked, 'qb'] }));
    await saveKit(db, KEY, b, { now: 't3' });
    assert.deepEqual(await names(db), ['cover-letter-1.md', 'cover-letter-2.md', 'draft-1.md', 'draft-2.md']);
    assert.deepEqual((await getKit(db, KEY)).kit.state, { asked: ['qa', 'qb'] });
    assert.deepEqual(await exportKit(db, KEY, tmp()), { version: 3 });
});

test('a second new kit under a taken key is stale', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({ 'draft-1.md': 'x' }), { now: 't1' });
    await assert.rejects(saveKit(db, KEY, folder({ 'draft-1.md': 'y' }), { now: 't2' }), stale);
});

test('replace drops old files and state', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({ 'draft-1.md': 'old', 'draft-4.md': 'old 4' }, { kit: { rounds: 2 } }), { now: 't1' });
    const dir = tmp();
    await exportKit(db, KEY, dir);
    rmSync(dir, { recursive: true }); // kit.yml's rerun builds the folder anew; the marker stays beside it
    cpSync(folder({ 'draft-1.md': 'new' }, { kit: { rounds: 1 } }), dir, { recursive: true });
    await saveKit(db, KEY, dir, { replace: true, now: 't2' });
    assert.deepEqual(await names(db), ['draft-1.md']);
    assert.deepEqual((await getKit(db, KEY)).kit.state, { rounds: 1 });
    assert.deepEqual(await getKitFile(db, KEY, 'draft-1.md'), { body: 'new' });
});

test('replace without kit.json resets state to {}', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({ 'draft-1.md': 'old' }, { kit: { rounds: 2 } }), { now: 't1' });
    const dir = tmp();
    await exportKit(db, KEY, dir);
    rmSync(join(dir, 'kit.json'));
    await saveKit(db, KEY, dir, { replace: true, now: 't2' });
    assert.deepEqual((await getKit(db, KEY)).kit.state, {});
});

test('413 over cap', async () => {
    const db = await fresh();
    await assert.rejects(saveKit(db, KEY, folder({ 'draft-1.md': 'x'.repeat(1_900_001) }), { now: 't1' }), { status: 413 });
    await assert.rejects(saveKit(db, KEY, folder({ 'resume.docx': new Uint8Array(1_400_001) }), { now: 't1' }), { status: 413 });
    assert.equal(await getKit(db, KEY), null);
    await saveKit(db, KEY, folder({ 'draft-1.md': 'x'.repeat(1_900_000) }), { now: 't1' });
});

test('listKits filters by companyKey; findKitByPosting finds by posting_id', async () => {
    const db = await fresh();
    await saveKit(db, KEY, folder({}), { now: 't1' });
    await saveKit(db, 'globex-eng', folder({}, { meta: { company: 'Globex Corp', role: 'Eng', postingId: 'p2' } }), { now: 't2' });
    const all = await listKits(db);
    assert.deepEqual(all.map((k) => k.key), ['globex-eng', KEY]);
    assert.deepEqual(all[1], { key: KEY, ...meta, updatedAt: 't1' });
    assert.deepEqual((await listKits(db, { companyKey: 'globex' })).map((k) => k.key), ['globex-eng']);
    assert.deepEqual(await listKits(db, { companyKey: 'nobody' }), []);
    assert.equal(await findKitByPosting(db, 'p2'), 'globex-eng');
    assert.equal(await findKitByPosting(db, 'p9'), null);
    assert.equal(await getKit(db, 'nope'), null);
});
