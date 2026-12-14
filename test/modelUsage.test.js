import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byTask, cleanRow, parseClaude, parseCodex } from '../lib/modelUsage.js';

test('claude: tokens summed over every model, cost from the result', () => {
    const result = { type: 'result', total_cost_usd: 1.5, num_turns: 9, modelUsage: {
        'claude-sonnet': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 300, cacheCreationInputTokens: 40 },
        'claude-haiku': { inputTokens: 1, outputTokens: 2 },
    } };
    assert.deepEqual(parseClaude(`noise\n${JSON.stringify(result)}\n`), { tokens: 373, costUSD: 1.5, turns: 9 });
    assert.equal(parseClaude('plain text, no json'), null);
});

test('codex: the last "tokens used" total', () => {
    assert.deepEqual(parseCodex('work\ntokens used\n12,345\n'), { tokens: 12345 });
    assert.deepEqual(parseCodex('tokens used: 5\n...\ntokens used: 7'), { tokens: 7 });
    assert.equal(parseCodex('nothing'), null);
});

test('cleanRow drops bad lines and odd values', () => {
    const ok = { id: 'a-1', at: '2026-12-13T10:00:00Z', runner: 'claude', model: 'claude', task: 'search/vertical', status: 'ok', durationMs: 5, tokens: 9, costUSD: 0.2 };
    assert.deepEqual(cleanRow(JSON.stringify(ok)).data, { runner: 'claude', model: 'claude', task: 'search/vertical', status: 'ok', durationMs: 5, tokens: 9, costUSD: 0.2 });
    assert.equal(cleanRow('{bad'), null);
    assert.equal(cleanRow(JSON.stringify({ ...ok, task: '<script>' })), null);
    assert.equal(cleanRow(JSON.stringify({ ...ok, at: 'never' })), null);
    assert.equal(cleanRow(JSON.stringify({ ...ok, tokens: -1 })).data.tokens, null);
});

test('byTask: share by cost for claude, by tokens for codex, unmeasured runs still counted', () => {
    const plans = byTask([
        { runner: 'claude', task: 'search/vertical', tokens: 100, costUSD: 3, durationMs: 60000 },
        { runner: 'claude', task: 'search/vertical', tokens: 300, costUSD: 3, durationMs: 180000 },
        { runner: 'claude', task: 'classify', tokens: 1000, costUSD: 2, durationMs: 60000 },
        { runner: 'claude', task: 'classify', tokens: null, durationMs: 60000 },
        { runner: 'codex', task: 'search/vertical', tokens: 30, durationMs: 0 },
        { runner: 'codex', task: 'review/vertical', tokens: 10, durationMs: 0 },
    ]);
    const claude = plans.find((p) => p.runner === 'claude');
    assert.equal(claude.metric, 'cost');
    assert.deepEqual(claude.tasks.map((t) => [t.task, t.runs, t.avgTokens, t.avgMinutes, t.share]), [
        ['search/vertical', 2, 200, 2, 0.75],
        ['classify', 2, 1000, 1, 0.25],
    ]);
    const codex = plans.find((p) => p.runner === 'codex');
    assert.equal(codex.metric, 'tokens');
    assert.deepEqual(codex.tasks.map((t) => t.share), [0.75, 0.25]);
});
