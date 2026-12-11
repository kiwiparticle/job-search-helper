import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plansOf, parseClaude, parseCodex, parseAgy, parseZai, claudeReset } from '../lib/usage.js';

const now = Date.parse('2026-12-11T15:00:00Z'); // 10am in New York

test('plansOf: one plan per CLI the enabled models use, GLM only for the Z.ai plan', () => {
    const models = [
        { id: 'a', runner: 'claude' }, { id: 'b', runner: 'claude', model: 'opus' }, { id: 'c', runner: 'codex', enabled: false },
        { id: 'd', runner: 'opencode', model: 'zai-coding-plan/glm-5.3-flash' }, { id: 'e', runner: 'opencode', model: 'llama-local/qwen' }, { id: 'f', runner: 'agy' },
    ];
    assert.deepEqual(plansOf({ models }).map((p) => p.plan), ['claude', 'gemini', 'glm']);
});

test('claudeReset: wall time in the named zone, today when no date, next year across New Year', () => {
    assert.equal(claudeReset('Dec 11, 1:10pm', 'America/New_York', now), '2026-12-11T18:10:00.000Z');
    assert.equal(claudeReset('9am', 'America/New_York', now), '2026-12-11T14:00:00.000Z');
    assert.equal(claudeReset('Jan 2, 12am', 'America/New_York', now), '2027-01-02T05:00:00.000Z');
    assert.equal(claudeReset('Jul 4, 12pm', 'America/New_York', Date.parse('2026-06-30T12:00:00Z')), '2026-07-04T16:00:00.000Z');
    assert.equal(claudeReset('soon', 'America/New_York', now), null);
    assert.equal(claudeReset('9am', 'Not/AZone', now), null);
});

test('parseClaude: session and all-models week as % left', () => {
    const text = `You are currently using your subscription to power your Claude Code usage

Current session: 27% used · resets Dec 11, 1:10pm (America/New_York)
Current week (all models): 51% used · resets Dec 12, 9am (America/New_York)
Current week (Fable): 0% used · resets Dec 12, 9am (America/New_York)`;
    assert.deepEqual(parseClaude(text, now), [
        { name: '5 h', left: 73, resetsAt: '2026-12-11T18:10:00.000Z' },
        { name: 'week', left: 49, resetsAt: '2026-12-12T14:00:00.000Z' },
    ]);
    assert.equal(parseClaude('Not logged in', now), null);
});

test('parseCodex: last rate_limits line; a passed reset reads full', () => {
    const line = (primary, secondary) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary, secondary } } });
    const soon = Math.floor(now / 1000) + 3600;
    const text = [
        line({ used_percent: 10, window_minutes: 300, resets_at: soon }, null),
        '{"type":"response_item","payload":{"text":"a page that says \\"rate_limits\\""}}',
        line({ used_percent: 63, window_minutes: 300, resets_at: soon }, { used_percent: 26.4, window_minutes: 10080, resets_at: Math.floor(now / 1000) - 60 }),
        '{"type":"response_item"}',
    ].join('\n');
    assert.deepEqual(parseCodex(text, now), [
        { name: '5 h', left: 37, resetsAt: new Date(soon * 1000).toISOString() },
        { name: 'week', left: 100, resetsAt: new Date(now - 60000).toISOString() },
    ]);
    assert.equal(parseCodex('{"type":"session_meta"}', now), null);
});

test('parseAgy: Gemini rows only, 5 h first', () => {
    const text = 'Gemini Models\tWeekly Limit Remaining\t92%\t2026-12-17T12:48:01Z\nGemini Models\tFive Hour Limit Remaining\t94%\t2026-12-11T18:21:34Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\n';
    assert.deepEqual(parseAgy(text, now), [
        { name: '5 h', left: 94, resetsAt: '2026-12-11T18:21:34.000Z' },
        { name: 'week', left: 92, resetsAt: '2026-12-17T12:48:01.000Z' },
    ]);
    assert.equal(parseAgy('Please log in\n', now), null);
});

test('parseZai: hour and week limits, unknown units skipped', () => {
    const body = { data: { limits: [
        { type: 'CREDIT_LIMIT', unit: 3, number: 5, percentage: 1, nextResetTime: now + 3600000 },
        { type: 'CREDIT_LIMIT', unit: 6, number: 1, percentage: 2, nextResetTime: now + 86400000 },
        { type: 'OTHER', unit: 9, number: 1, percentage: 50 },
    ] } };
    assert.deepEqual(parseZai(body, now), [
        { name: '5 h', left: 99, resetsAt: new Date(now + 3600000).toISOString() },
        { name: 'week', left: 98, resetsAt: new Date(now + 86400000).toISOString() },
    ]);
    assert.equal(parseZai({ code: 401 }, now), null);
});
