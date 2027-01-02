import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankCompany } from '../lib/companies.js';
import { autoFill } from '../lib/autoFill.js';
import { FILL_FIELDS, autoFillTargets } from '../lib/fillTargets.js';
import { writeRows, loadAll } from '../lib/store.js';
import { sqliteD1, applySchema } from './sqliteD1.js';

const verticals = ['Gov'];
const full = { ...Object.fromEntries(FILL_FIELDS.map((f) => [f, 'x'])), fingerprint: '4/5 solid', vertical: 'Gov' };
const co = (name, extra) => ({ ...blankCompany(name), ...extra });
const job = (name, extra) => ({ id: `id-${name}`, companyKey: blankCompany(name).key, role: 'Engineer', url: '', modelSays: 'lead', wasLead: true, fit: 4, ...extra });
const companies = [co('Lead'), co('Triaged'), co('Low'), co('Full', full), co('Tried', { factsTried: 'x' }), co('Gone'), co('NoLabel', { ...full, vertical: '' })];
const postings = [
    job('Lead'), job('Triaged', { modelSays: '', wasLead: false, fit: undefined, triage: { keep: true, fit: 5 } }), job('Low', { fit: 3 }),
    job('Full'), job('Tried'), job('Gone', { posted: 'no' }), job('NoLabel'),
];

test('targets New jobs at the fit, with info missing and not yet tried', () => {
    assert.deepEqual(autoFillTargets(companies, postings, { minFit: 4, verticals }).sort(), ['Lead', 'NoLabel', 'Triaged']);
});

const seeded = async () => {
    const db = sqliteD1();
    await applySchema(db);
    const c = co('Lead'), p = job('Lead');
    await writeRows(db, { companies: [{ id: c.key, version: null, record: c }], postings: [{ id: p.id, version: null, record: p }] });
    return db;
};
const run = (db, dispatch) => autoFill(db, { minFit: 4, verticals, at: '2026-11-15T10:00:00Z', dispatch });

test('each company is tried once', async () => {
    const db = await seeded(), sent = [];
    assert.equal(await run(db, (name) => sent.push(name)), 1);
    assert.equal(await run(db, (name) => sent.push(name)), 0);
    assert.deepEqual(sent, ['Lead']);
});

test('a failed dispatch leaves the company to try again', async () => {
    const db = await seeded();
    await assert.rejects(run(db, () => { throw new Error('no runner'); }), /no runner/);
    const [{ record }] = await loadAll(db, 'companies');
    assert.equal(record.factsTried, undefined);
    assert.equal(record.fillRequested, undefined);
});

test('a company marked since the list was read is skipped', async () => {
    for (const mark of [{ factsTried: 'x' }, { fillRequested: new Date().toISOString() }]) {
        const db = await seeded(), sent = [];
        // Another finish marks it after this run listed the companies (it lists the postings next).
        const prepare = db.prepare.bind(db);
        db.prepare = (q) => { if (/FROM postings/.test(q)) db.exec(`UPDATE companies SET data = json_patch(data, '${JSON.stringify(mark)}'), version = version + 1`); return prepare(q); };
        assert.equal(await run(db, (name) => sent.push(name)), 0, JSON.stringify(mark));
        assert.deepEqual(sent, []);
    }
});
