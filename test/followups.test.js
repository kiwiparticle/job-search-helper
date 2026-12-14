import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { saveFollowUp, latestFollowUp } from '../lib/followups.js';
import { onRequestGet } from '../functions/api/followup.js';

async function fresh() {
    const db = sqliteD1();
    await applySchema(db);
    return db;
}
const get = (db, id) => onRequestGet({ request: new Request(`https://x.test/api/followup${id === undefined ? '' : `?id=${encodeURIComponent(id)}`}`), env: { DB: db } });

test('numbers 1,2,3', async () => {
    const db = await fresh();
    assert.deepEqual([await saveFollowUp(db, 'a', 'x', 't'), await saveFollowUp(db, 'a', 'y', 't'), await saveFollowUp(db, 'a', 'z', 't')], [1, 2, 3]);
    assert.equal(await saveFollowUp(db, 'b', 'x', 't'), 1);
});

test('latest returns newest, null when none', async () => {
    const db = await fresh();
    assert.equal(await latestFollowUp(db, 'a'), null);
    for (let i = 1; i <= 10; i++) await saveFollowUp(db, 'a', `draft ${i}`, 't');
    assert.equal(await latestFollowUp(db, 'a'), 'draft 10');
});

test('refuses past followup-99', async () => {
    const db = await fresh();
    await db.prepare("INSERT INTO followups (id, n, body, at) VALUES ('a', 99, 'x', 't')").run();
    await assert.rejects(saveFollowUp(db, 'a', 'x', 't'), (e) => e.status === 409 && e.message === 'Limit reached (followup-99).');
});

test('endpoint returns text, null, and 400 on a bad id', async () => {
    const db = await fresh();
    await saveFollowUp(db, 'acme-staff-a1', 'hello', 't');
    assert.deepEqual(await (await get(db, 'acme-staff-a1')).json(), { text: 'hello' });
    assert.deepEqual(await (await get(db, 'nope')).json(), { text: null });
    for (const bad of [undefined, '', '../x', 'A', '-a', 'a'.repeat(202)]) assert.equal((await get(db, bad)).status, 400);
});
