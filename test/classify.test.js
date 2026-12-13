import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickCompanies, cleanClassify, prepareClassify, finishClassify, CLASSIFY_BATCH } from '../lib/classify.js';
import { setVertical } from '../lib/ownerActions.js';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { writeRows, loadSome } from '../lib/store.js';

const co = (key, over = {}) => ({ key, name: key, stance: 'Watching', domain: `${key} software`, jobs: {}, applications: [], ...over });
const NAMES = ['Digital fabrication and CNC (CAD/CAM)', 'Education'];

test('pickCompanies takes companies with no current vertical, tracked first, never an owner pick', () => {
    const cs = [
        co('dorm', { stance: 'Dormant' }), co('none', { stance: '' }), co('watch'),
        co('set', { vertical: 'Education' }), co('other', { vertical: 'Other' }), co('renamed', { vertical: 'Old name', stance: 'Ruled out' }),
        co('mine', { vertical: 'Old name', verticalBy: 'owner' }),
    ];
    const out = pickCompanies(cs, NAMES);
    assert.deepEqual(out.companies.map((c) => c.key), ['watch', 'dorm', 'none', 'renamed']);
    assert.deepEqual(Object.keys(out.companies[0]), ['key', 'name', 'domain', 'facts']);
    assert.equal(out.left, 0);
    const many = pickCompanies(Array.from({ length: CLASSIFY_BATCH + 5 }, (_, i) => co(`c${i}`)), NAMES);
    assert.deepEqual([many.companies.length, many.left], [CLASSIFY_BATCH, 5]);
});

test('cleanClassify keeps known keys once, with a listed vertical stored as written in the list', () => {
    const ctx = { verticals: [...NAMES, 'Other'], companies: [co('a'), co('b'), co('c')] };
    const out = cleanClassify([{ key: 'a', vertical: 'education ' }, { key: 'a', vertical: 'Other' }, { key: 'b', vertical: 'Made up' }, { key: 'x', vertical: 'Other' }, { key: 'c', vertical: 'Other' }], ctx);
    assert.deepEqual([...out.verticals], [['a', 'Education'], ['c', 'Other']]);
    assert.equal(out.dropped, 3);
});

test('cleanClassify takes the vertical as its number in the list, 1 first', () => {
    const ctx = { verticals: [...NAMES, 'Other'], companies: [co('a'), co('b'), co('c'), co('d')] };
    const out = cleanClassify([{ key: 'a', vertical: 1 }, { key: 'b', vertical: 3 }, { key: 'c', vertical: 4 }, { key: 'd', vertical: 0 }], ctx);
    assert.deepEqual([...out.verticals], [['a', NAMES[0]], ['b', 'Other']]);
    assert.equal(out.dropped, 2);
});

test('finishClassify writes once per run and never over a vertical set meanwhile', async () => {
    const db = sqliteD1();
    await applySchema(db);
    const rows = [co('a'), co('b'), co('c', { vertical: 'Education' })];
    await writeRows(db, { companies: rows.map((record) => ({ id: record.key, version: null, record })) });
    const repo = mkdtempSync(join(tmpdir(), 'classify-repo-'));
    mkdirSync(join(repo, 'data'));
    writeFileSync(join(repo, 'data/verticals.json'), JSON.stringify(NAMES.map((name) => ({ name, group: 'Core' }))));
    const dir = mkdtempSync(join(tmpdir(), 'classify-'));
    assert.deepEqual(await prepareClassify(db, dir, repo), { model: 'claude', count: 2, left: 0 });
    // The owner picks b's vertical while the model works.
    const b = (await loadSome(db, 'companies', ['b'])).get('b');
    await writeRows(db, { companies: [{ id: 'b', version: b.version, record: { ...b.record, vertical: 'Education', verticalBy: 'owner' } }] });
    writeFileSync(join(dir, 'status.txt'), 'ok\n');
    writeFileSync(join(dir, 'classify.json'), JSON.stringify([{ key: 'a', vertical: 'Digital fabrication and CNC (CAD/CAM)' }, { key: 'b', vertical: 'Other' }]));
    const r = await finishClassify(db, dir, dir, { at: 'T1', model: 'claude' });
    assert.deepEqual([r.written, r.dropped, r.left], [1, 0, 0]);
    assert.deepEqual(await finishClassify(db, dir, dir, { at: 'T1', model: 'claude' }), r);
    const after = await loadSome(db, 'companies', ['a', 'b']);
    assert.equal(after.get('a').record.vertical, 'Digital fabrication and CNC (CAD/CAM)');
    assert.equal(after.get('b').record.vertical, 'Education');
});

test('setVertical marks the owner pick; empty hands it back', () => {
    const c = co('a', { vertical: 'Other' });
    setVertical(c, { vertical: 'Education', today: '2026-12-12' });
    assert.deepEqual([c.vertical, c.verticalBy], ['Education', 'owner']);
    setVertical(c, { vertical: '', today: '2026-12-12' });
    assert.deepEqual([c.vertical, c.verticalBy], [undefined, undefined]);
    assert.deepEqual(c.events.map((e) => e.text), ['Vertical set to Education', 'Vertical cleared']);
    setVertical(c, { vertical: 'x'.repeat(550), today: '2026-12-12' }); // real vertical names run long
    assert.equal(c.vertical.length, 550);
});
