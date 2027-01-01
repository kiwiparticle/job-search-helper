import test from 'node:test';
import assert from 'node:assert/strict';
import { findLead, findWriteUp, isFullWriteUp, reviewRuns } from '../lib/writeUp.js';

const posting = { leadKey: 'acmehealth::staff', url: 'https://x.example/1', firstRun: 'r1', runs: ['r1', 'r2', 'r3'], lastRun: '2026-12-20-sweep-0148' };
const full = { key: 'acmehealth::staff', overview: 'Build it.' };
const short = { key: 'acmehealth::staff', overview: '', opinions: { a: { note: 'Too big', assessment: null } } };
const from = (reports) => async (run) => reports[run] ?? null;

test('runs are newest first, once each, without sweeps', () => assert.deepEqual(reviewRuns(posting), ['r3', 'r2', 'r1']));

test('an older full write-up beats a newer short, missing or absent one', async () => {
    const got = await findWriteUp(posting, from({ r2: { leads: [short] }, r1: { leads: [full] } }));
    assert.deepEqual([got.run, got.lead, got.newest], ['r1', full, null]);
});

test('the newest full write-up wins and older runs are not read', async () => {
    const read = [];
    const got = await findWriteUp(posting, async (run) => { read.push(run); return { leads: [full] }; });
    assert.deepEqual([got.run, read], ['r3', ['r3']]);
});

test('with no full one, the newest short one; with none, null', async () => {
    assert.equal((await findWriteUp(posting, from({ r2: { nearMisses: [short] }, r1: { nearMisses: [short] } }))).run, 'r2');
    assert.equal((await findWriteUp(posting, from({}))).lead, null);
});

test('a renamed company matches by link and role, never by link alone', () => {
    const was = { key: 'acme::staff', url: 'https://x.example/1' };
    assert.equal(findLead({ leads: [was] }, posting), was);
    assert.equal(findLead({ leads: [{ ...was, key: 'acme::junior' }] }, posting), undefined);
    assert.equal(findLead({ leads: [{ ...was, url: 'https://x.example/2' }] }, posting), undefined);
    assert.equal(findLead({ leads: [{ key: 'acme::staff', url: '' }] }, { ...posting, url: '' }), undefined);
});

test('an overview or one assessment makes a write-up full, old reports included', () => {
    assert.deepEqual([full, short, { claude: { assessment: { for: ['x'] } }, codex: null }, undefined].map(isFullWriteUp), [true, false, true, false]);
});
