import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickCompanies, pickJobs, cleanRescore, applyRescore, applyFingerprint, finishRescore, prepareRescore } from '../lib/rescore.js';
import { handleAction } from '../functions/lib/handlers.js';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { writeRows, loadSome, loadAll, finishedResult } from '../lib/store.js';

const co = (key, over = {}) => ({ key, name: key, stance: 'Watching', jobs: {}, applications: [], ...over });
const post = (id, over = {}) => ({ id, companyKey: 'a', leadKey: id, role: 'Senior Engineer ' + id, url: 'https://x.com/' + id, modelSays: 'lead', source: 'search', firstRun: '2026-11-20', lastRun: '2026-11-20', posted: 'yes', ...over });
const saved = (id) => ({ [id]: { state: 'saved', leadKey: id } });

test('pickJobs takes saved, applying and flagged jobs with a posting, not ruled out, not applied', () => {
    const cs = [
        co('a', { jobs: { ...saved('s1'), ...saved('nopost'), ap2: { ...saved('ap2').ap2, state: 'applying' } }, jobFlags: { f1: { at: '2026-11-01', role: 'x', leadKey: 'f1' } }, notes: [{ at: '2026-11-02', text: 'likes it' }], jobNotes: { s1: [{ at: '2026-11-03', text: 'async' }] } }),
        co('b', { stance: 'Ruled out', jobs: saved('r1') }),
        co('c', { jobs: saved('ap1'), applications: [{ postingId: 'ap1', leadKey: 'ap1', outcome: 'applied' }] }),
    ];
    const ps = [post('s1'), post('ap2'), post('f1'), post('r1', { companyKey: 'b' }), post('ap1', { companyKey: 'c' })];
    const out = pickJobs(cs, ps);
    assert.deepEqual(out.jobs.map((j) => j.postingId).sort(), ['ap2', 'f1', 's1']);
    assert.deepEqual(out.companies.map((c) => c.key), ['a']);
    assert.deepEqual(out.companies[0].notes, ['likes it', 'Senior Engineer s1: async']);
});

test('pickJobs wide adds open leads and near misses, saved first, and skips what this round already did', () => {
    const cs = [co('a', { jobs: { ...saved('s1'), k1: { state: 'skipped', leadKey: 'k1' } } }), co('b', { stance: 'Ruled out' })];
    const pass = (id, fit, over = {}) => post(id, { modelSays: 'pass', wasLead: false, fit, ...over });
    const ps = [
        pass('n2', 2), pass('n3', 3), post('l1', { wasLead: true }), post('s1'),
        pass('n1', 1), pass('k1', 3), pass('g1', 3, { goneAt: '2026-12-01' }), pass('f1', 3, { filteredBy: 6 }), pass('r1', 3, { companyKey: 'b' }),
        pass('done', 3, { rescore: { at: '2026-12-10T10:00:00Z' } }),
    ];
    assert.deepEqual(pickJobs(cs, ps).jobs.map((j) => j.postingId), ['s1']);
    const wide = pickJobs(cs, ps, { wide: true, since: '2026-12-10T09:00:00Z' });
    assert.deepEqual(wide.jobs.map((j) => j.postingId), ['s1', 'l1', 'n3', 'n2']);
    assert.equal(wide.left, 0);
});

test('pickJobs with ids takes exactly the listed jobs the owner has not decided on, batched', () => {
    const cs = [co('a', { jobs: { k1: { state: 'skipped', leadKey: 'k1' } } }), co('b', { stance: 'Ruled out' })];
    const pass = (id, over = {}) => post(id, { modelSays: 'pass', wasLead: false, fit: 1, ...over });
    const ps = [pass('x1'), pass('x2'), pass('off'), pass('k1'), pass('g1', { goneAt: '2026-12-01' }), pass('r1', { companyKey: 'b' }),
        pass('done', { rescore: { at: '2026-12-10T10:00:00Z' } })];
    const out = pickJobs(cs, ps, { ids: new Set(['x1', 'x2', 'k1', 'g1', 'r1', 'done']), since: '2026-12-10T09:00:00Z' });
    assert.deepEqual(out.jobs.map((j) => j.postingId).sort(), ['x1', 'x2']);
    assert.equal(out.left, 0);
});

test('applyRescore makes a near miss that now scores 4+ a lead', () => {
    const p = post('n3', { modelSays: 'pass', wasLead: false, fit: 3 });
    const up = applyRescore(p, co('a'), { fit: 4, why: 'size no longer counts' }, null, { by: 'claude', at: 'T' });
    assert.deepEqual([up.posting.modelSays, up.posting.wasLead, up.promoted, up.event], ['lead', true, true, 'Re-check: Senior Engineer n3: fit 3→4, now a lead']);
    const stay = applyRescore(p, co('a'), { fit: 3, why: '' }, null, { by: 'claude', at: 'T' });
    assert.deepEqual([stay.posting.modelSays, stay.promoted], ['pass', undefined]);
});

test('cleanRescore keeps known ids and valid scores', () => {
    const ctx = { jobs: [{ postingId: 'p1', companyKey: 'a' }, { postingId: 'p2', companyKey: 'a' }], companies: [{ key: 'a' }, { key: 'b' }] };
    const out = cleanRescore({
        jobs: [{ postingId: 'p1', fit: 4, why: ' ' + 'w'.repeat(500) }, { postingId: 'zz', fit: 3 }, { postingId: 'p2', fit: 7 }],
        companies: [{ key: 'a', fingerprint: 4, fingerprintText: '4/5 solid; async' }, { key: 'b', fingerprint: 9 }, { key: 'nope', fingerprint: 1 }],
    }, ctx);
    assert.deepEqual([...out.jobs.keys()], ['p1']);
    assert.equal(out.jobs.get('p1').why.length, 400);
    assert.deepEqual([...out.companies], [['a', { fingerprint: 4, text: '4/5 solid; async' }]]);
    assert.equal(out.dropped, 4);
    const mismatch = cleanRescore({ jobs: [], companies: [{ key: 'a', fingerprint: 4, fingerprintText: '5/5 solid; great' }, { key: 'b', fingerprint: null, fingerprintText: 'Unscored — thin evidence' }] }, ctx);
    assert.equal(cleanRescore({ jobs: [], companies: [{ key: 'a', fingerprint: 4, fingerprintText: '4 great' }] }, ctx).companies.get('a').text, null);
    assert.deepEqual([...mismatch.companies], [['a', { fingerprint: 4, text: null }], ['b', { fingerprint: null, text: 'Unscored — thin evidence' }]]);
});

test('a pace failure survives re-scoring without becoming thin evidence', () => {
    const company = co('a', { fingerprint: '4/5; friendly team' });
    const ctx = { jobs: [], companies: [{ key: 'a' }] };
    const result = cleanRescore({ companies: [{ key: 'a', fingerprint: null, fingerprintText: 'Pace fail; repeated engineer accounts of weekend work' }] }, ctx);
    const updated = applyFingerprint(company, result.companies.get('a'), company.fingerprint, { at: '2026-12-10' });
    assert.equal(updated.company.fingerprint, 'Pace fail; repeated engineer accounts of weekend work');
    const contradictory = cleanRescore({ companies: [{ key: 'a', fingerprint: 4, fingerprintText: 'Pace fail; weekend work' }] }, ctx);
    assert.equal(contradictory.companies.get('a').text, null);
});

test('applyRescore writes fit, rescore and an event naming what moved', () => {
    const p = post('p1', { fit: 3 });
    const c = co('a', { fingerprint: '2/5; thin' });
    const r = applyRescore(p, c, { fit: 4, why: 'async counts' }, { fingerprint: 4 }, { by: 'claude', at: 'T' });
    assert.equal(r.posting.fit, 4);
    assert.deepEqual(r.posting.rescore, { at: 'T', by: 'claude', fitFrom: 3, fitTo: 4, fingerprintFrom: 2, fingerprintTo: 4, why: 'async counts' });
    assert.equal(r.event, 'Re-check: Senior Engineer p1: fit 3→4');
    const same = applyRescore(p, c, { fit: 3, why: 'same' }, { fingerprint: 2 }, { by: 'claude', at: 'T' });
    assert.equal(same.event, null);
    assert.equal(same.posting.rescore.fitTo, 3);
    const fpOnly = applyRescore(p, c, { fit: 3, why: 'x' }, { fingerprint: 4 }, { by: 'claude', at: 'T' });
    assert.equal(fpOnly.event, null);
    assert.equal(fpOnly.posting.rescore.fingerprintTo, 4);
});

test('applyFingerprint rewrites the text with its guards', () => {
    const c = co('a', { fingerprint: '2/5; thin' });
    const r = applyFingerprint(c, { fingerprint: 4, text: '4/5 solid; async' }, '2/5; thin', { at: '2026-11-23T05:00:00Z' });
    assert.equal(r.company.fingerprint, '4/5 solid; async');
    assert.equal(r.event, 'Re-check: fingerprint 2→4 (was: 2/5; thin)');
    assert.deepEqual(r.company.events.at(-1), { date: '2026-11-23', at: r.company.events.at(-1).at, by: 'run', text: r.event });
    const co4 = { fingerprint: 4, text: '4/5 solid; async' };
    assert.equal(applyFingerprint({ ...c, applications: [{ outcome: 'applied' }] }, co4, '2/5; thin', { at: 'T' }), null);
    assert.equal(applyFingerprint({ ...c, stance: 'Ruled out' }, co4, '2/5; thin', { at: 'T' }), null);
    assert.equal(applyFingerprint(c, co4, 'older text', { at: 'T' }), null);
    assert.equal(applyFingerprint(c, { fingerprint: 4, text: null }, '2/5; thin', { at: 'T' }), null);
    assert.equal(applyFingerprint(c, { fingerprint: 2, text: '2/5; thin' }, '2/5; thin', { at: 'T' }), null);
});

async function seed() {
    const db = sqliteD1();
    await applySchema(db);
    const c = co('a', { fingerprint: '2/5; thin', jobs: { ...saved('p1'), ...saved('p2') } });
    await writeRows(db, { companies: [{ id: 'a', version: null, record: c }], postings: [post('p1', { fit: 3 }), post('p2')].map((record) => ({ id: record.id, version: null, record })) });
    const dir = mkdtempSync(join(tmpdir(), 'rescore-'));
    const repo = new URL('..', import.meta.url).pathname;
    return { db, dir, repo };
}

test('finishRescore writes once per run and syncs the fingerprint text', async () => {
    const { db, dir, repo } = await seed();
    const out = await prepareRescore(db, dir, repo);
    assert.equal(out.count, 2);
    writeFileSync(join(dir, 'status.txt'), 'ok\n');
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({
        jobs: [{ postingId: 'p1', fit: 4, why: 'async' }, { postingId: 'p2', fit: 2, why: 'meh' }, { postingId: 'bad', fit: 9 }],
        companies: [{ key: 'a', fingerprint: 4, fingerprintText: '4/5 solid; async team' }],
    }));
    const r = await finishRescore(db, dir, dir, { at: 'T1', model: 'claude' });
    assert.deepEqual(r, { changed: 2, unchanged: 0, rewritten: 1, skipped: 0, dropped: 1, promoted: 0, summary: '2 jobs · 2 changed' });
    const again = await finishRescore(db, dir, dir, { at: 'T1', model: 'claude' });
    assert.deepEqual(again, r);
    const p1 = (await loadSome(db, 'postings', ['p1'])).get('p1');
    assert.equal(p1.version, 2);
    assert.deepEqual([p1.record.fit, p1.record.rescore.fingerprintFrom, p1.record.rescore.fingerprintTo], [4, 2, 4]);
    const a = (await loadSome(db, 'companies', ['a'])).get('a');
    assert.equal(a.record.fingerprint, '4/5 solid; async team');
    assert.equal(a.record.events.filter((e) => e.text.startsWith('Re-check: fingerprint')).length, 1);
    assert.equal(a.record.events.filter((e) => e.text.startsWith('Re-check: Senior')).length, 2);
    assert.ok((await db.prepare("SELECT run FROM finished_runs WHERE run = 'rescore:T1'").first()));
    assert.equal((await loadAll(db, 'postings')).length, 2);
});

test('finishRescore skips the text when the company changed since prepare', async () => {
    const { db, dir, repo } = await seed();
    await prepareRescore(db, dir, repo);
    const a = (await loadSome(db, 'companies', ['a'])).get('a');
    await writeRows(db, { companies: [{ id: 'a', version: a.version, record: { ...a.record, fingerprint: '3/5; owner edit' } }] });
    writeFileSync(join(dir, 'status.txt'), 'ok\n');
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: [{ postingId: 'p1', fit: 4, why: 'x' }], companies: [{ key: 'a', fingerprint: 4, fingerprintText: '4/5 solid; async team' }] }));
    const r = await finishRescore(db, dir, dir, { at: 'T2', model: 'claude' });
    assert.deepEqual([r.rewritten, r.skipped], [0, 1]);
    assert.equal((await loadSome(db, 'companies', ['a'])).get('a').record.fingerprint, '3/5; owner edit');
    const p1 = (await loadSome(db, 'postings', ['p1'])).get('p1').record;
    assert.equal(p1.fit, 4);
    // The text wasn't written, so the posting keeps the old fingerprint score.
    assert.equal(p1.rescore.fingerprintTo, p1.rescore.fingerprintFrom);
});

test('finishRescore refuses when the model did not finish ok', async () => {
    const { db, dir, repo } = await seed();
    await prepareRescore(db, dir, repo);
    writeFileSync(join(dir, 'status.txt'), 'failed\n');
    await assert.rejects(finishRescore(db, dir, dir, { at: 'T3', model: 'claude' }), /Model run did not finish ok/);
});

test('finishRescore throws and records nothing when rescore.json is missing or has no usable job', async () => {
    const { db, dir, repo } = await seed();
    await prepareRescore(db, dir, repo);
    writeFileSync(join(dir, 'status.txt'), 'ok\n');
    await assert.rejects(finishRescore(db, dir, dir, { at: 'T4', model: 'claude' }), /no usable rescore\.json/);
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: [{ postingId: 'nope', fit: 3 }], companies: [] }));
    await assert.rejects(finishRescore(db, dir, dir, { at: 'T4', model: 'claude' }), /no usable rescore\.json/);
    assert.equal(await finishedResult(db, 'rescore:T4'), null);
});

test('runSearch dispatches rescore.yml with no inputs', async () => {
    const calls = [];
    const deps = { gh: { dispatch: async (w, i) => calls.push([w, i]) }, db: sqliteD1() };
    assert.equal((await handleAction({ type: 'run', workflow: 'rescore' }, deps)).status, 202);
    assert.deepEqual(calls, [['rescore.yml', {}]]);
});

test('cleanRescore refuses 0 and a score with no confidence word', () => {
    const ctx = { jobs: [], companies: [{ key: 'a' }, { key: 'b' }, { key: 'c' }] };
    const { companies, dropped } = cleanRescore({ companies: [
        { key: 'a', fingerprint: 0, fingerprintText: '0/5 solid; bad' },
        { key: 'b', fingerprint: 4, fingerprintText: '4/5; good reviews' },
        { key: 'c', fingerprint: 4, fingerprintText: '4/5 some; good reviews' },
    ] }, ctx);
    assert.equal(dropped, 1);
    assert.deepEqual([companies.get('b').text, companies.get('c').text], [null, '4/5 some; good reviews']);
});

test('pickCompanies takes evidence or a score, skips protected and already handled ones', () => {
    const cs = [
        co('score', { fingerprint: '3/5; old' }), co('culture', { culture: 'Glassdoor 4.5' }), co('pace', { fingerprint: 'Pace fail; crunch' }),
        co('empty'), co('thin', { fingerprint: 'Unscored — thin evidence' }),
        co('out', { stance: 'Ruled out', culture: 'x' }), co('applied', { culture: 'x', applications: [{ outcome: 'applied' }] }),
        co('done', { culture: 'x', fingerprintCheckedAt: 'T2' }), co('older', { culture: 'x', fingerprintCheckedAt: 'T0' }),
    ];
    const out = pickCompanies(cs, 'T1');
    assert.deepEqual(out.companies.map((c) => c.key), ['score', 'culture', 'pace', 'older']);
    assert.deepEqual([out.jobs, out.left], [[], 0]);
    assert.equal(pickCompanies(Array.from({ length: 130 }, (_, i) => co('c' + i, { culture: 'x' }))).left, 30);
});

test('a companies-only batch writes fingerprints, stamps unchanged ones and leaves postings alone', async () => {
    const { db, dir, repo } = await seed();
    await writeRows(db, { companies: [
        { id: 'same', version: null, record: co('same', { fingerprint: '3/5 some; ordinary' }) },
        { id: 'missed', version: null, record: co('missed', { culture: 'x' }) }] });
    const out = await prepareRescore(db, dir, repo, { companiesOnly: true, since: 'T1' });
    assert.equal(out.count, 3);
    writeFileSync(join(dir, 'status.txt'), 'ok\n');
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: [], companies: [] }));
    await assert.rejects(finishRescore(db, dir, dir, { at: 'T1', model: 'claude' }), /no usable rescore\.json/);
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: [], companies: [
        { key: 'a', fingerprint: 4, fingerprintText: '4/5 solid; good reviews' }, { key: 'same', fingerprint: 3, fingerprintText: '3/5 some; ordinary' }] }));
    const r = await finishRescore(db, dir, dir, { at: 'T1', model: 'claude' });
    assert.deepEqual([r.changed, r.unchanged, r.skipped, r.left], [1, 1, 0, 0]);
    const rows = await loadSome(db, 'companies', ['a', 'same', 'missed']);
    assert.equal(rows.get('a').record.fingerprint, '4/5 solid; good reviews');
    assert.deepEqual(['a', 'same', 'missed'].map((k) => rows.get(k).record.fingerprintCheckedAt), ['T1', 'T1', undefined]);
    for (const p of (await loadSome(db, 'postings', ['p1', 'p2'])).values()) assert.equal(p.version, 1);
    assert.deepEqual(await finishRescore(db, dir, dir, { at: 'T1', model: 'claude' }), r);
});

test('finishRescore never makes a hybrid or closed near miss a lead', async () => {
    const db = await sqliteD1();
    await applySchema(db);
    const uuid = (n) => `${n}1111111-1111-4111-8111-111111111111`;
    const near = (n) => post(`ashby:${uuid(n)}`, { url: `https://jobs.ashbyhq.com/a/${uuid(n)}`, leadKey: `k${n}`, role: `Engineer ${n}`, modelSays: 'pass', wasLead: false, fit: 3 });
    const ps = [near(1), near(2), near(3)];
    await writeRows(db, { companies: [{ id: 'a', version: null, record: co('a') }], postings: ps.map((record) => ({ id: record.id, version: null, record })) });
    const dir = mkdtempSync(join(tmpdir(), 'rescore-'));
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ jobs: ps.map((p) => ({ postingId: p.id, companyKey: 'a' })), companies: [{ key: 'a' }], wide: true, left: 0 }));
    writeFileSync(join(dir, 'status.txt'), 'ok');
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: ps.map((p) => ({ postingId: p.id, fit: 5, why: 'w' })), companies: [] }));
    const jobs = [{ id: uuid(1), location: 'SF', isRemote: true, workplaceType: 'Hybrid' }, { id: uuid(2), location: 'US', isRemote: true, workplaceType: 'Remote' }];
    const deps = { fetchImpl: async () => new Response(JSON.stringify({ jobs })), lookup: async () => [{ address: '93.184.216.34', family: 4 }] };
    const r = await finishRescore(db, dir, dir, { at: 'T1', model: 'claude', deps, filter: { version: 4, dropHybrid: true } });
    assert.equal(r.promoted, 1);
    const got = await loadSome(db, 'postings', ps.map((p) => p.id));
    const is = (p) => { const x = got.get(p.id).record; return [x.modelSays, x.wasLead, x.fit, x.filterReason, x.posted]; };
    assert.deepEqual(ps.map(is), [['pass', false, 5, 'role is hybrid', 'yes'], ['lead', true, 5, undefined, 'yes'], ['pass', false, 5, undefined, 'no']]);
    const texts = (await loadSome(db, 'companies', ['a'])).get('a').record.events.map((e) => e.text);
    assert.deepEqual(texts, ['Re-check: Engineer 1: fit 3→5, not a lead: role is hybrid', 'Re-check: Engineer 2: fit 3→5, now a lead', 'Re-check: Engineer 3: fit 3→5, not a lead: posting is down']);
});

test('finishRescore names the new leads no run wrote up in full', async () => {
    const db = await sqliteD1();
    await applySchema(db);
    const near = (id, over) => post(id, { role: `Engineer ${id}`, modelSays: 'pass', wasLead: false, fit: 3, ...over });
    const ps = [near('bare'), near('written'), near('nolink', { url: '' }), near('low')];
    await writeRows(db, { companies: [{ id: 'a', version: null, record: co('a') }], postings: ps.map((record) => ({ id: record.id, version: null, record })) });
    const dir = mkdtempSync(join(tmpdir(), 'rescore-'));
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ jobs: ps.map((p) => ({ postingId: p.id, companyKey: 'a' })), companies: [{ key: 'a' }], wide: true, left: 0 }));
    writeFileSync(join(dir, 'status.txt'), 'ok');
    writeFileSync(join(dir, 'rescore.json'), JSON.stringify({ jobs: ps.map((p) => ({ postingId: p.id, fit: p.id === 'low' ? 3 : 4, why: 'w' })), companies: [] }));
    const r = await finishRescore(db, dir, dir, { at: 'T1', model: 'claude', writtenUp: async (p) => p.id === 'written' });
    assert.equal(r.promoted, 3);
    assert.deepEqual(r.toReview, [{ company: 'a', role: 'Engineer bare', url: 'https://x.com/bare' }]);
    assert.match(r.summary, / · 3 now leads · 1 to review$/);
});

test('pickJobs filled takes only jobs scored before a lookup added company info', () => {
    const cs = [co('a', { filledAt: '2026-12-30T01:57:00.000Z' }), co('b')];
    const lead = (id, over) => post(id, { wasLead: true, ...over });
    const ps = [lead('old', { rescore: { at: '2026-12-29T23:39:38Z' } }), lead('never'), lead('fresh', { rescore: { at: '2026-12-30T02:00:00Z' } }), lead('nofill', { companyKey: 'b' })];
    assert.deepEqual(pickJobs(cs, ps, { filled: true }).jobs.map((j) => j.postingId).sort(), ['never', 'old']);
});

test('the model sees travel, the earlier pass reason and company facts', async () => {
    const { db, dir, repo } = await seed();
    const a = (await loadSome(db, 'companies', ['a'])).get('a');
    const p1 = (await loadSome(db, 'postings', ['p1'])).get('p1');
    await writeRows(db, { companies: [{ id: 'a', version: a.version, record: { ...a.record, facts: 'Java and Oracle.' } }],
        postings: [{ id: 'p1', version: p1.version, record: { ...p1.record, travel: 'quarterly offsites' } }],
        passReasons: [{ postingId: 'p1', run: 'r', reason: 'Java-primary', at: 'T0' }] });
    await prepareRescore(db, dir, repo);
    const ctx = JSON.parse(readFileSync(join(dir, 'context.json'), 'utf8'));
    const p = (id) => ctx.jobs.find((j) => j.postingId === id).posting;
    assert.deepEqual([p('p1').travel, p('p1').passReason], ['quarterly offsites', 'Java-primary']);
    assert.ok(!('travel' in p('p2')) && !('passReason' in p('p2')));
    assert.equal(ctx.companies[0].facts, 'Java and Oracle.');
});
