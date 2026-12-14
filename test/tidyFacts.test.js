import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { loadAll, writeRows } from '../lib/store.js';
import { cleanTidy, prepareTidy, finishTidy, tidyTargets } from '../lib/tidyFacts.js';
import { factsBlock, waiting } from '../lib/supplement.js';
import { ownerFacts } from '../bin/facts-export.js';
import { handleAction } from '../functions/lib/handlers.js';

const SECTIONS = ['Initech', 'Projects'];
const repo = () => {
    const d = mkdtempSync(join(tmpdir(), 'tidy-'));
    mkdirSync(join(d, 'data'));
    writeFileSync(join(d, 'data', 'master-sections.json'), JSON.stringify(SECTIONS));
    return d;
};
const db0 = async () => { const db = sqliteD1(); await applySchema(db); return db; };
const fact = (id, extra = {}) => ({ id, text: `answer ${id}`, question: `question ${id}?`, kit: 'acme-staff', at: `2026-12-0${id.length}T00:00:00Z`, status: 'open', ...extra });
const seed = async (db, list) => writeRows(db, { supplement: list.map((r) => ({ id: r.id, version: null, record: r })) });
const rows = async (db) => Object.fromEntries((await loadAll(db, 'supplement')).map((r) => [r.id, r.record]));
const out = (proposals, status = 'ok') => {
    const d = mkdtempSync(join(tmpdir(), 'tidy-out-'));
    writeFileSync(join(d, 'status.txt'), status);
    writeFileSync(join(d, 'tidy.json'), JSON.stringify({ proposals }));
    return d;
};
const gh = () => { const calls = []; return { calls, dispatch: async (workflow, inputs) => calls.push({ workflow, inputs }) }; };
const act = (db, g, body) => handleAction(body, { db, gh: g, today: () => '2026-12-14', now: () => '2026-12-14T00:00:00Z' }).then(async (r) => [r.status, await r.json()]);

test('factsBlock leaves out proposed, folded, accepted and dismissed rows, and one-kit answers for another kit', () => {
    const list = [fact('a'), fact('b', { status: 'proposed', text: 'p' }), fact('c', { status: 'folded' }), fact('d', { status: 'accepted' }), fact('e', { status: 'dismissed' }), fact('f', { kitOnly: true })];
    assert.deepEqual(factsBlock(list, 'other-kit').split('\n'), ['- Asked: "question a?" The owner answered: answer a']);
    assert.equal(factsBlock(list, 'acme-staff').split('\n').length, 2, 'the one-kit answer goes to its own kit');
});

test('facts-export gives a one-kit answer to its kit only', async () => {
    const db = await db0();
    await seed(db, [fact('a', { kitOnly: true })]);
    assert.match(await ownerFacts(db, 'acme-staff'), /answer a/);
    assert.equal(await ownerFacts(db, 'other-kit'), '');
});

test('tidyTargets and prepareTidy skip answers in an open proposal and one-kit answers', async () => {
    const db = await db0();
    await seed(db, [fact('a'), fact('bb'), fact('ccc', { kitOnly: true }), fact('dddd', { status: 'merged' }), { id: 'tidy:T:1', tidy: 'master', from: ['bb'], text: 'x', at: 'T', status: 'proposed' }]);
    const d = repo();
    assert.deepEqual(await prepareTidy(db, join(d, 'ctx'), d), { model: 'claude', count: 1 });
    const ctx = JSON.parse(readFileSync(join(d, 'ctx', 'context.json'), 'utf8'));
    assert.deepEqual(ctx.answers.map((a) => a.id), ['a']);
    assert.deepEqual(ctx.answers[0], { id: 'a', question: 'question a?', answer: 'answer a', kit: 'acme-staff', at: '2026-12-01T00:00:00Z' });
    assert.deepEqual(ctx.sections, SECTIONS);
    assert.equal(tidyTargets([]).length, 0);
});

test('cleanTidy drops unknown kinds, ids not open, reused ids, bad headings, empty text and missing reasons', () => {
    const openIds = new Set(['a', 'b', 'c', 'd']);
    const good = { tidy: 'master', from: ['a', 'b'], section: 'Initech', text: 'One fact.', conflict: 'They differ.' };
    const { kept, dropped } = cleanTidy({ proposals: [
        good,
        { tidy: 'master', from: ['b', 'c'], section: 'Initech', text: 'Reuses b.' },
        { tidy: 'master', from: ['c'], section: 'Nope', text: 'Bad heading.' },
        { tidy: 'master', from: ['c'], section: 'Initech', text: ' ' },
        { tidy: 'master', from: ['zz'], section: 'Initech', text: 'Not open.' },
        { tidy: 'rewrite', from: ['c'] },
        { tidy: 'kit', from: ['c'] },
        { tidy: 'drop', from: ['d', 'd'], why: 'Skipped.' },
    ] }, { openIds, sections: SECTIONS });
    assert.deepEqual(kept, [{ ...good }, { tidy: 'drop', from: ['d'], text: '', why: 'Skipped.' }]);
    assert.equal(dropped.length, 6);
    assert.match(dropped.join('\n'), /reuses an answer/);
    assert.match(dropped.join('\n'), /"Nope" is not in data\/master-sections.json/);
});

test('finishTidy saves proposed rows once per run, and refuses a failed model run', async () => {
    const db = await db0();
    await seed(db, [fact('a'), fact('bb')]);
    const d = repo();
    const o = out([{ tidy: 'master', from: ['a', 'bb'], section: 'Initech', text: 'Both.' }]);
    assert.deepEqual(await finishTidy(db, o, d, 'T1'), { saved: 1, dropped: [] });
    const p = (await rows(db))['tidy:T1:1'];
    assert.deepEqual([p.status, p.from, p.section, p.run], ['proposed', ['a', 'bb'], 'Initech', 'T1']);
    assert.deepEqual(await finishTidy(db, o, d, 'T1'), { saved: 0, dropped: [] });
    await assert.rejects(finishTidy(db, out([], 'failed'), d, 'T2'), /did not finish ok/);
    assert.deepEqual(await finishTidy(db, out([{ tidy: 'drop', from: ['a'], why: 'x' }]), d, 'T3'), { saved: 0, dropped: ['drop (1 answers): names an answer that is not open'] }, 'an answer already in an open proposal is not open to another run');
});

const proposalDb = async (proposal) => {
    const db = await db0();
    await seed(db, [fact('a'), fact('bb'), { id: 'tidy:T:1', at: 'T', status: 'proposed', text: '', ...proposal }]);
    return db;
};

test('acceptTidy master: folds the answers and dispatches merge-master; a failed merge leaves it an open fact', async () => {
    const db = await proposalDb({ tidy: 'master', from: ['a', 'bb'], text: 'Both.', section: 'Initech' });
    const g = gh();
    assert.equal((await act(db, g, { type: 'acceptTidy', id: 'tidy:T:1', mode: 'master', section: 'Projects', text: 'Both, edited.' }))[0], 202);
    assert.deepEqual(g.calls, [{ workflow: 'merge-master.yml', inputs: { id: 'tidy:T:1' } }]);
    let r = await rows(db);
    assert.deepEqual([r['tidy:T:1'].status, r['tidy:T:1'].section, r['tidy:T:1'].text], ['merging', 'Projects', 'Both, edited.']);
    assert.deepEqual([r.a.status, r.a.into, r.bb.status], ['folded', 'tidy:T:1', 'folded']);
    assert.equal(factsBlock(Object.values(r), 'acme-staff'), '- Both, edited.', 'kits get the one fact, not the answers');
    // merge-master's reject path: the proposal goes back to open with the error.
    await writeRows(db, { supplement: [{ id: 'tidy:T:1', version: (await loadAll(db, 'supplement')).find((x) => x.id === 'tidy:T:1').version, record: { ...r['tidy:T:1'], status: 'open', error: 'No heading' } }] });
    r = await rows(db);
    assert.equal(factsBlock(Object.values(r), 'acme-staff'), '- Both, edited.');
    assert.deepEqual(waiting(Object.values(r)).answers.map((e) => e.id), ['tidy:T:1']);
});

test('acceptTidy master as one fact: open, no merge, answers folded', async () => {
    const db = await proposalDb({ tidy: 'master', from: ['a', 'bb'], text: 'Both.', section: 'Initech' });
    const g = gh();
    assert.equal((await act(db, g, { type: 'acceptTidy', id: 'tidy:T:1', mode: 'fact' }))[0], 200);
    const r = await rows(db);
    assert.deepEqual([r['tidy:T:1'].status, r.a.status, r.bb.status, g.calls.length], ['open', 'folded', 'folded', 0]);
});

test('acceptTidy kit marks the answers kitOnly; drop dismisses them', async () => {
    let db = await proposalDb({ tidy: 'kit', from: ['a'], why: 'Only Acme.' });
    assert.equal((await act(db, gh(), { type: 'acceptTidy', id: 'tidy:T:1' }))[0], 200);
    let r = await rows(db);
    assert.deepEqual([r['tidy:T:1'].status, r.a.status, r.a.kitOnly, r.bb.kitOnly], ['accepted', 'open', true, undefined]);
    db = await proposalDb({ tidy: 'drop', from: ['a', 'bb'], why: 'Empty.' });
    assert.equal((await act(db, gh(), { type: 'acceptTidy', id: 'tidy:T:1' }))[0], 200);
    r = await rows(db);
    assert.deepEqual([r['tidy:T:1'].status, r.a.status, r.bb.status], ['accepted', 'dismissed', 'dismissed']);
});

test('acceptTidy refuses when an answer changed since the proposal, and changes nothing', async () => {
    const db = await proposalDb({ tidy: 'master', from: ['a', 'bb'], text: 'Both.', section: 'Initech' });
    await act(db, gh(), { type: 'dismissSupplement', id: 'bb' });
    const g = gh();
    const [status, body] = await act(db, g, { type: 'acceptTidy', id: 'tidy:T:1', mode: 'master', section: 'Initech' });
    assert.equal(status, 409);
    assert.match(body.error, /changed since/);
    const r = await rows(db);
    assert.deepEqual([r['tidy:T:1'].status, r.a.status, g.calls.length], ['proposed', 'open', 0]);
    assert.equal((await act(db, g, { type: 'acceptTidy', id: 'tidy:T:9' }))[0], 404);
});

test('waiting counts a proposal once and hides the answers it covers', () => {
    const list = [fact('a'), fact('bb'), fact('ccc'), fact('dd'), fact('e'), { id: 'tidy:T:1', status: 'proposed', from: ['a', 'bb', 'ccc'] }];
    const w = waiting(list);
    assert.equal(w.proposals.length + w.answers.length, 3);
});

test('Run now on tidy dispatches tidy-facts.yml', async () => {
    const db = await db0();
    const g = gh();
    assert.equal((await act(db, g, { type: 'run', workflow: 'tidy' }))[0], 202);
    assert.deepEqual(g.calls, [{ workflow: 'tidy-facts.yml', inputs: {} }]);
});
