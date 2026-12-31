import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { followUpName, saveFollowUp } from '../lib/followups.js';
import { prepareFollowUp } from '../lib/followupRun.js';
import { writeRows } from '../lib/store.js';
import { applySchema, sqliteD1 } from './sqliteD1.js';

const ID = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const link = (id) => `https://jobs.ashbyhq.com/acme/${id}`;
const deps = (jobs) => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: async () => new Response(JSON.stringify({ jobs })) });

async function setup(leadId, extra = {}) {
    const db = sqliteD1();
    await applySchema(db);
    await writeRows(db, {
        companies: [{ id: 'acme', version: null, record: { key: 'acme', name: 'Acme', domain: 'Payouts', facts: 'Sends gift cards.', applications: [{ id: 'a1', role: 'Engineer', url: link(ID), postingId: `ashby:${ID}`, appliedOn: '2026-11-01', outcome: 'applied', ...extra }] } }],
        postings: [{ id: `ashby:${ID}`, version: null, record: { id: `ashby:${ID}`, companyKey: 'acme', leadKey: 'acme::engineer', role: 'Engineer', url: link(ID) } }],
    });
    const repo = mkdtempSync(join(tmpdir(), 'fu-'));
    mkdirSync(join(repo, 'runs', 'r1'), { recursive: true });
    writeFileSync(join(repo, 'runs', 'index.json'), '[{"run":"r1"}]');
    writeFileSync(join(repo, 'runs', 'r1', 'report.json'), JSON.stringify({ leads: [{ key: 'acme::engineer', company: 'Acme', url: link(leadId), overview: 'Owns billing.' }] }));
    const dir = join(repo, 'kit');
    return { db, run: (d) => prepareFollowUp(db, repo, dir, { company: 'Acme', applicationId: 'a1' }, d), dir, about: () => JSON.parse(readFileSync(join(dir, 'about.json'), 'utf8')) };
}

test('no kit: reads the live posting, and adds company facts and this posting\'s write-up', async () => {
    const t = await setup(ID);
    assert.deepEqual(await t.run(deps([{ id: ID, descriptionPlain: 'Build the billing API.' }])), { posting: 'ok', writeUp: true });
    assert.match(readFileSync(join(t.dir, 'posting.md'), 'utf8'), /billing API/);
    assert.deepEqual(t.about(), { company: { name: 'Acme', domain: 'Payouts', facts: 'Sends gift cards.' }, job: { overview: 'Owns billing.' } });
});

test('a write-up of another posting with the same title is left out, and a gone posting writes no file', async () => {
    const t = await setup(OTHER);
    assert.deepEqual(await t.run(deps([])), { posting: 'gone', writeUp: false });
    assert.ok(!existsSync(join(t.dir, 'posting.md')));
    assert.equal(t.about().job, undefined);
});

test('a kit\'s saved posting is kept, with no fetch', async () => {
    const t = await setup(ID);
    mkdirSync(t.dir);
    writeFileSync(join(t.dir, 'posting.md'), 'saved');
    assert.equal((await t.run({ fetchImpl: () => { throw new Error('fetched'); } })).posting, 'kit');
    assert.equal(readFileSync(join(t.dir, 'posting.md'), 'utf8'), 'saved');
});

test('a second follow-up carries the dates sent and the last draft; a first one carries neither', async () => {
    const t = await setup(ID, { followUps: ['2026-11-10T15:00:00.000Z'] });
    await saveFollowUp(t.db, followUpName('Acme', 'Engineer', 'a1'), 'First email', 't');
    await t.run(deps([]));
    assert.deepEqual([t.about().followUpsSent, t.about().lastDraft], [['2026-11-10'], 'First email']);
});
