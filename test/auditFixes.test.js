// One test per bug from the 2027-01-02 audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAll, CLOSED } from '../lib/postingCheck.js';
import { blankPosting } from '../lib/postingsFile.js';
import { blankCompany, needsCultureFill } from '../lib/companies.js';
import { applyProposal, mergeInto } from '../lib/ownerActions.js';
import { boardOf, knownBoard } from '../lib/boardSweep.js';
import { boardUrl } from '../lib/boardResolve.js';
import { claudeReset } from '../lib/usage.js';
import { decode } from '../lib/html.js';
import { feedRows } from '../lib/feeds.js';
import { finishTune } from '../lib/tune.js';
import { finishTriage } from '../lib/triage.js';
import { roleTest } from '../lib/titleWords.js';
import { sweepPostings } from '../lib/sweepPostings.js';
import { finishedResult, loadAll, loadSome, writeRows } from '../lib/store.js';
import { handleAction } from '../functions/lib/handlers.js';
import { prepareAsk } from '../lib/askRun.js';
import { sqliteD1, applySchema } from './sqliteD1.js';

const co = (name, o = {}) => ({ ...blankCompany(name), stance: 'Watching', ...o });
const post = (o = {}) => ({ ...blankPosting({ id: 'key:p1', companyKey: 'acme', leadKey: 'acme::staffengineer', role: 'Staff Engineer', url: 'https://acme.com/careers/x', source: 'run' }), ...o });
const fresh = async (rows = {}) => { const db = sqliteD1(); await applySchema(db); await writeRows(db, rows); return db; };
const row = (record) => ({ id: record.key ?? record.id, version: null, record });
const outDir = (files) => { const d = mkdtempSync(join(tmpdir(), 'audit-')); for (const [f, v] of Object.entries(files)) writeFileSync(join(d, f), v); return d; };
const filter = { version: 1, titleMust: [], titleMustNot: [], levels: [], locations: [] };

test('the daily check covers flagged and watched leads', async () => {
    const deps = { lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: async () => new Response('', { status: 404 }) };
    const lead = post({ wasLead: true, modelSays: 'lead', posted: 'yes', firstRun: '2026-12-20-daily-060000' });
    for (const extra of [{}, { jobFlags: { 'key:p1': { at: '2026-12-21' } } }, { flag: { at: '2026-12-01' } }]) {
        const [p] = await checkAll({ companies: [co('Acme', extra)], postings: [lead] }, { today: '2027-01-02', ...deps });
        assert.equal(p.posted, 'no', JSON.stringify(extra));
    }
});

test('CLOSED: a filled position, not "open until filled"', () => {
    for (const t of ['This position has been filled', 'Position filled', 'The position is filled.']) assert.ok(CLOSED.test(t), t);
    for (const t of ['Open until position filled', 'Open until the position is filled', 'open until this position has been filled']) assert.ok(!CLOSED.test(t), t);
});

test('mergeInto fills the target\'s empty facts and never replaces its own', () => {
    const t = co('Acme', { culture: 'Mine' });
    mergeInto(t, co('Beta', { culture: 'Theirs', facts: 'Makes maps', jobsUrl: 'https://x.co/jobs', fingerprint: '4/5 solid; x', vertical: 'Maps', verticalBy: 'owner' }), { today: '2027-01-02' });
    assert.deepEqual([t.culture, t.facts, t.jobsUrl, t.fingerprint, t.vertical, t.verticalBy], ['Mine', 'Makes maps', 'https://x.co/jobs', '4/5 solid; x', 'Maps', 'owner']);
});

test('mergeCompany moves kits, follow-ups and the ask thread; a kit whose key is taken stays', async () => {
    const db = await fresh({ companies: [co('Acme'), co('Beta')].map(row) });
    const kit = (key, ck, company) => db.prepare("INSERT INTO kits (key, company_key, company, role, updated_at, version) VALUES (?, ?, ?, 'R', 't', 1)").bind(key, ck, company);
    const msg = (thread, n, text) => db.prepare("INSERT INTO ask_messages (thread, n, by, at, text) VALUES (?, ?, 'owner', ?, ?)").bind(thread, n, text, text);
    await db.batch([kit('beta-swe', 'beta', 'Beta'), kit('beta-pm', 'beta', 'Beta'), kit('acme-pm', 'acme', 'Acme'),
        db.prepare("INSERT INTO kit_files (kit_key, name, body, at) VALUES ('beta-swe', 'draft-1.md', 'x', 't'), ('beta-pm', 'draft-1.md', 'x', 't')").bind(),
        db.prepare("INSERT INTO followups (id, n, body, at) VALUES ('beta-swe-123', 1, 'hi', 't')").bind(),
        db.prepare("INSERT INTO ask_threads (thread, company) VALUES ('acme', 'Acme'), ('beta', 'Beta')").bind(),
        msg('acme', 1, 'a1'), msg('beta', 1, 'b1'), msg('beta', 2, 'b2')]);
    const res = await handleAction({ type: 'mergeCompany', from: 'Beta', into: 'Acme', confirmed: true }, { db, gh: {} });
    assert.equal(res.status, 200);
    const all = async (sql) => (await db.prepare(sql).all()).results.map((r) => Object.values(r).join('|'));
    assert.deepEqual(await all('SELECT key, company FROM kits ORDER BY key'), ['acme-pm|Acme', 'acme-swe|Acme', 'beta-pm|Beta']);
    assert.deepEqual(await all('SELECT kit_key FROM kit_files ORDER BY kit_key'), ['acme-swe', 'beta-pm']);
    assert.deepEqual(await all('SELECT id FROM followups'), ['acme-swe-123']);
    assert.deepEqual(await all('SELECT thread, n, text FROM ask_messages ORDER BY n'), ['acme|1|a1', 'acme|2|b1', 'acme|3|b2']);
    assert.deepEqual(await all('SELECT thread FROM ask_threads'), ['acme']);
});

test('unreadable tune and triage output records nothing, so a rerun works', async () => {
    const db = await fresh();
    await assert.rejects(finishTune(db, outDir({ 'status.txt': 'ok', 'proposals.json': '{broken' }), '.', 'T'), /no usable proposals.json/);
    assert.equal(await finishedResult(db, 'tune:T'), null);
    await assert.rejects(finishTriage(db, outDir({ 'status.txt': 'ok', 'triage.json': '{broken' }), outDir({ 'context.json': '{"roles":[]}' }), { at: 'T', model: 'm' }), /no usable triage.json/);
    assert.equal(await finishedResult(db, 'triage:T'), null);
});

test('a repost is a new job once the old one is gone; a feed waits 30 days', () => {
    const role = { id: 'new1', company: 'Acme', title: 'Staff Engineer', url: 'https://x.test/new1', location: 'Remote', feed: 'Remote OK' };
    const feed = (p) => feedRows({ companies: [co('Acme')], postings: [p], roles: [role], run: '2027-01-02-sweep-0400', filter, isRole: () => true }).postings.map((x) => x.id);
    assert.deepEqual(feed(post({ posted: 'yes' })), []);
    assert.deepEqual(feed(post({ posted: 'no', goneAt: '2026-12-28' })), []);
    assert.deepEqual(feed(post({ posted: 'no', goneAt: '2026-10-01' })), ['new1']);
    const sweep = (p) => sweepPostings({ companies: [co('Acme')], postings: [p], results: [{ status: 'ok', company: 'Acme', roles: [role] }], run: '2027-01-02-sweep-0400' }).map((x) => x.id);
    assert.deepEqual(sweep(post({ posted: 'yes' })), []);
    assert.deepEqual(sweep(post({ posted: 'no', goneAt: '2026-12-28' })), ['new1']);
});

test('postings of a merged-in company still count as the company\'s own', () => {
    const merged = co('Acme', { aliases: ['Beta'] });
    const old = post({ companyKey: 'beta', leadKey: 'beta::staffengineer', posted: 'yes', url: 'https://jobs.lever.co/beta/1' });
    const results = [{ status: 'ok', company: 'Acme', roles: [{ id: 'n', title: 'Staff Engineer', url: 'https://x.test/n' }] }];
    assert.deepEqual(sweepPostings({ companies: [merged], postings: [old], results, run: '2027-01-02-sweep-0400' }), []);
    assert.deepEqual(knownBoard(merged, [old]), { kind: 'lever', slug: 'beta' });
});

test('a bad character reference stays as written', () => {
    assert.equal(decode('A &#9999999; &#x26; &amp;'), 'A &#9999999; & &');
});

test('a bare reset time long past is tomorrow\'s', () => {
    const now = Date.parse('2027-01-03T04:00:00Z'); // Jan 2, 11pm in New York
    assert.equal(claudeReset('1:10am', 'America/New_York', now), '2027-01-03T06:10:00.000Z');
    assert.equal(claudeReset('11:30pm', 'America/New_York', now), '2027-01-03T04:30:00.000Z');
});

test('ask reads draft 10, not draft 9', async () => {
    const db = await fresh({ companies: [row(co('Acme'))] });
    await db.batch([db.prepare("INSERT INTO kits (key, company_key, company, role, updated_at, version) VALUES ('acme-swe', 'acme', 'Acme', 'SWE', 't', 1)").bind(),
        ...[1, 9, 10].map((n) => db.prepare("INSERT INTO kit_files (kit_key, name, body, at) VALUES ('acme-swe', ?, ?, 't')").bind(`draft-${n}.md`, `v${n}`))]);
    const dir = outDir({});
    await prepareAsk(db, dir, dir, { company: 'Acme', question: 'q', kit: 'acme-swe' });
    assert.equal(readFileSync(join(dir, 'kit', 'resume.md'), 'utf8'), 'v10');
});

test('loadSome never sends D1 more than 100 variables', async () => {
    const real = await fresh({ companies: Array.from({ length: 250 }, (_, i) => row(co(`C${i}`))) });
    let most = 0;
    const db = { prepare: (sql) => { const s = real.prepare(sql); return { bind: (...v) => { most = Math.max(most, v.length); return s.bind(...v); } }; } };
    assert.equal((await loadSome(db, 'companies', Array.from({ length: 250 }, (_, i) => `c${i}`))).size, 250);
    assert.ok(most <= 100);
});

test('applyTune: a failed start goes back to open, and a stuck one can be tried again', async () => {
    const db = await fresh({ tune: [{ id: 'tune:t:1', version: null, record: { id: 'tune:t:1', status: 'open' } }] });
    const status = async () => (await loadAll(db, 'tune'))[0].record.status;
    const body = { type: 'applyTune', id: 'tune:t:1', confirmed: true };
    assert.equal((await handleAction(body, { db, gh: { dispatch: async () => { throw new Error('down'); } } })).status, 502);
    assert.equal(await status(), 'open');
    for (let i = 0; i < 2; i++) assert.equal((await handleAction(body, { db, gh: { dispatch: async () => {} } })).status, 202);
    assert.equal(await status(), 'applying');
});

test('a lookup that never finished stops blocking new ones after 30 minutes', () => {
    const now = Date.parse('2027-01-02T12:00:00Z');
    assert.equal(needsCultureFill(co('A', { fillRequested: '2027-01-02T11:50:00Z' }), now), false);
    assert.equal(needsCultureFill(co('A', { fillRequested: '2027-01-02T11:00:00Z' }), now), true);
});

test('accepting a Ruled out proposal cleans up like Rule out', () => {
    const c = co('Acme', { flag: { at: 'x' }, jobFlags: { a: {} }, ruleOutSuggested: { by: 'm', reason: 'r' }, jobs: { a: { state: 'saved' } },
        proposals: [{ id: '1', by: 'claude', base: { stance: 'Watching' }, changes: { stance: 'Ruled out' } }] });
    applyProposal(c, { id: '1', confirmed: true, today: '2027-01-02' });
    assert.deepEqual([c.stance, c.flag, c.jobFlags, c.ruleOutSuggested, c.jobs.a.state], ['Ruled out', undefined, undefined, undefined, 'skipped']);
});

test('an empty roleWords list means the defaults', () => {
    assert.equal(roleTest({ roleWords: [], roleNotWords: [] })('Staff Engineer'), true);
    assert.equal(roleTest({ roleWords: [], roleNotWords: [] })('Nurse'), false);
});

test('boardUrl round-trips ADP, UKG and iCIMS', () => {
    for (const b of [{ kind: 'adp', slug: 'abc-1' }, { kind: 'adp', slug: 'abc-1|9_2' }, { kind: 'icims', slug: 'jobs-acme.icims.com' },
        { kind: 'ukg', slug: 'recruiting2.ultipro.com/ACM100/45a5691f-f554-94c1-1066-60b749d0c878' }]) assert.deepEqual(boardOf(boardUrl(b)), b);
});
