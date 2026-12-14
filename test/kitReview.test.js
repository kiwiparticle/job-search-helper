import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readReview, mergeReviews, askedBlock } from '../lib/kitReview.js';

test('readReview drops bad states and non-strings, and caps', () => {
    const r = readReview(JSON.stringify({ keywords: [{ term: 'A', state: 'used' }, { term: 'B', state: 'bogus' }, { state: 'used' }], truth: ['x', 5, ''] }));
    assert.deepEqual(r, { keywords: [{ term: 'A', state: 'used' }], truth: ['x'], questions: [], changes: [], ready: false });
    assert.equal(readReview('not json'), null);
});

test('mergeReviews: worse state wins, truth unions, same model replaces its entry, other kit fields stay', () => {
    const kit = { drafter: 'codex', reviewer: 'claude', rounds: 2, reviews: [{ model: 'claude', at: 'old' }, { model: 'codex', at: 'old' }] };
    const out = mergeReviews(kit, [
        { model: 'claude', keywords: [{ term: 'React', state: 'used' }, { term: 'Go', state: 'missing' }], truth: ['a'] },
        { model: 'codex', keywords: [{ term: 'react', state: 'missing' }, { term: 'Go', state: 'not-in-master' }], truth: ['a', 'b'] },
    ], 'now');
    assert.deepEqual(out.keywords, [{ term: 'react', state: 'missing' }, { term: 'Go', state: 'not-in-master' }]);
    assert.deepEqual(out.truth, ['a', 'b']);
    assert.deepEqual(out.reviews, [{ model: 'claude', at: 'now' }, { model: 'codex', at: 'now' }]);
    assert.equal(out.drafter, 'codex');
    const one = mergeReviews(out, [{ model: 'claude', keywords: [], truth: [] }], 'later');
    assert.deepEqual(one.reviews, [{ model: 'codex', at: 'now' }, { model: 'claude', at: 'later' }]);
});

test('asked keeps every question across reviews; askedBlock adds the current ones and an earlier model\'s', () => {
    const q = (question) => ({ question });
    const one = mergeReviews({}, [{ model: 'claude', keywords: [], truth: [], questions: [q('Redis?'), q('Go?')] }], 'T1');
    const two = mergeReviews(one, [{ model: 'codex', keywords: [], truth: [], questions: [q('redis?'), q('Kafka?')] }], 'T2');
    assert.deepEqual(two.questions.map((x) => x.question), ['redis?', 'Kafka?']);
    assert.deepEqual(two.asked, ['redis?', 'Go?', 'Kafka?']);
    assert.equal(askedBlock({ questions: [q('Legacy?')] }, [{ questions: [q('Go?')] }]), '- Legacy?\n- Go?');
    assert.equal(askedBlock({}), '');
});

test('readyAt: set only when every reviewer says ready, cleared by a later not-ready review', () => {
    const r = (model, ready) => ({ model, keywords: [], truth: [], questions: [], ready });
    assert.equal(readReview(JSON.stringify({ ready: 'yes' })).ready, false);
    assert.equal(mergeReviews({}, [r('claude', true), r('codex', false)], 'T1').readyAt, undefined);
    const both = mergeReviews({}, [r('claude', true), r('codex', true)], 'T1');
    assert.equal(both.readyAt, 'T1');
    assert.equal(mergeReviews(both, [r('claude', false)], 'T2').readyAt, undefined);
});

test('changes: kept per piece with the model that suggested them, junk dropped, replaced by the next review', () => {
    const r = readReview(JSON.stringify({ changes: [{ change: ' Add .NET Core next to C# ', piece: 'resume' }, { change: 'x', piece: 'answers' }, { piece: 'resume' }] }));
    assert.deepEqual(r.changes, [{ change: 'Add .NET Core next to C#', piece: 'resume' }]);
    const one = mergeReviews({}, [{ model: 'claude', ...r }, { model: 'codex', keywords: [], truth: [], questions: [], changes: [{ change: 'add .net core next to c#', piece: 'resume' }, { change: 'Name the company', piece: 'cover-letter' }] }], 'T1');
    assert.deepEqual(one.changes, [{ change: 'add .net core next to c#', piece: 'resume', model: 'codex' }, { change: 'Name the company', piece: 'cover-letter', model: 'codex' }]);
    assert.deepEqual(mergeReviews(one, [{ model: 'claude', keywords: [], truth: [], questions: [], changes: [] }], 'T2').changes, []);
});
