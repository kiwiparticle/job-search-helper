import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleAction } from '../functions/lib/handlers.js';
import { readSeen } from '../functions/lib/seen.js';
import { sqliteD1, applySchema } from './sqliteD1.js';

test('markRead: marks add up across calls, Status keeps one time, old marks are pruned, bad input refused', async () => {
    const db = sqliteD1();
    await applySchema(db);
    const send = (b) => handleAction({ type: 'markRead', ...b }, { db });
    assert.deepEqual(await readSeen(db), { new: [], runs: [], statusAt: null });
    await db.prepare("INSERT INTO seen (kind, id, at) VALUES ('new', 'old', '2020-01-01T00:00:00.000Z')").run();
    assert.equal((await send({ kind: 'new', ids: ['p1', 'p2'] })).status, 200);
    assert.equal((await send({ kind: 'new', ids: ['p2', 'p3'] })).status, 200);
    assert.equal((await send({ kind: 'run', ids: ['2026-12-13-daily-1'] })).status, 200);
    assert.equal((await send({ kind: 'status' })).status, 200);
    const s = await readSeen(db);
    assert.deepEqual(s.new.sort(), ['p1', 'p2', 'p3']);
    assert.deepEqual(s.runs, ['2026-12-13-daily-1']);
    assert.match(s.statusAt, /^\d{4}-/);
    assert.equal((await send({ kind: 'bogus', ids: ['x'] })).status, 400);
    assert.equal((await send({ kind: 'new', ids: [] })).status, 400);
    assert.equal((await send({ kind: 'new', ids: [5] })).status, 400);
});
