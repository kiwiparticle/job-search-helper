import test from 'node:test';
import assert from 'node:assert/strict';
import { nextBatch } from '../lib/chain.js';

const route = { searchers: ['claude', 'codex'], reviewer: null };
test('chain continues only while roles were judged and some remain', () => {
    assert.deepEqual(nextBatch({ sweep: { judged: 30, left: 12 } }, route, '3'), { workflow: 'tracked', sweep_roles: '30', chain: '2', more: '0', searchers: 'claude,codex', reviewer: 'each' });
    assert.equal(nextBatch({ sweep: { judged: 0, left: 12 } }, route, '3'), null);
    assert.equal(nextBatch({ sweep: { judged: 5, left: 0 } }, route, '3'), null);
    assert.equal(nextBatch({ sweep: { judged: 5, left: 5 } }, route, '0'), null);
    assert.equal(nextBatch({}, route, '3'), null);
    assert.equal(nextBatch({ sweep: { judged: 30, left: 61 } }, route, '9').more, '2'); // 3 batches for 61, this one plus 2
    assert.equal(nextBatch({ sweep: { judged: 30, left: 900 } }, route, '3').more, '2'); // capped by the budget
    assert.equal(nextBatch({ sweep: { judged: 5, left: 5 } }, { searchers: ['qwen'], reviewer: 'none' }, '1').reviewer, 'none');
});

test('parts: each company lands in exactly one, and the chain keeps its part', async () => {
    const { parseShard, inShard } = await import('../lib/chain.js');
    assert.deepEqual(parseShard('2/3'), { i: 2, n: 3 });
    for (const bad of ['', '0/3', '4/3', '1/11', 'x', '2/3/1']) assert.equal(parseShard(bad), null);
    const names = Array.from({ length: 60 }, (_, k) => `Company ${k}`);
    const parts = [1, 2, 3].map((i) => names.filter((n) => inShard({ i, n: 3 }, n)));
    assert.equal(parts.flat().length, 60);
    assert.equal(new Set(parts.flat()).size, 60);
    assert.ok(parts.every((p) => p.length > 5)); // roughly even
    assert.equal(nextBatch({ sweep: { judged: 30, left: 12 } }, route, '3', '2/3').shard, '2/3');
    assert.equal(nextBatch({ sweep: { judged: 30, left: 12 } }, route, '3', '').shard, undefined);
});
