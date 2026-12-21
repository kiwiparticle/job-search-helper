import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readReview, readQuestion, mergeReviews, askedBlock, suggestedBlock, priorBlock, addOwnerNote } from '../lib/kitReview.js';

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

test('a blocker change means not ready, even when the reviewer says ready', () => {
    const r = readReview(JSON.stringify({ ready: true, changes: [{ change: 'Fix the date', piece: 'resume', blocker: true }, { change: 'Polish', piece: 'resume', blocker: 'yes' }] }));
    assert.equal(r.ready, false);
    assert.deepEqual(r.changes, [{ change: 'Fix the date', piece: 'resume', blocker: true }, { change: 'Polish', piece: 'resume' }]);
    assert.equal(readReview(JSON.stringify({ ready: true, changes: [{ change: 'Polish', piece: 'resume' }] })).ready, true);
});

test('priorBlock: last review\'s changes plus only the owner notes after it; empty before any review', () => {
    assert.equal(priorBlock({}), '');
    let kit = { reviews: [{ model: 'codex', at: '2026-12-02T00:00:00Z' }], changes: [{ change: 'Add Go', piece: 'resume', blocker: true }, { change: 'Name the company', piece: 'cover-letter' }] };
    kit = addOwnerNote(kit, 'resume', 'old note', '2026-12-01T00:00:00Z');
    kit = addOwnerNote(kit, 'resume', 'The owner said no to these suggested changes...\n- Add Go', '2026-12-03T00:00:00Z');
    const b = priorBlock(kit);
    assert.match(b, /on 2026-12-02/);
    assert.match(b, /- \[resume, blocker\] Add Go\n- \[cover-letter\] Name the company/);
    assert.match(b, /\[resume\] The owner said no/);
    assert.doesNotMatch(b, /old note/);
    for (let i = 0; i < 12; i++) kit = addOwnerNote(kit, 'resume', `n${i}`, 'x');
    assert.equal(kit.ownerNotes.length, 10);
});

test('readQuestion keeps a known kind, options only on a pick, and makes a thin pick plain text', () => {
    assert.deepEqual(readQuestion({ question: ' Kafka? ', kind: 'yes-no', options: ['x', 'y'] }), { question: 'Kafka?', why: '', kind: 'yes-no' });
    assert.deepEqual(readQuestion({ question: 'On call?', kind: 'pick', options: ['Weekly', 5, ' ', 'Never'] }), { question: 'On call?', why: '', kind: 'pick', options: ['Weekly', 'Never'] });
    assert.equal(readQuestion({ question: 'Remote?', kind: 'pick', options: ['Yes'] }).kind, 'short');
    assert.equal(readQuestion({ question: 'x', kind: 'essay' }).kind, undefined);
});

test('readQuestion keeps pick-several, and keys follow-ups by the exact answer', () => {
    const several = readQuestion({ question: 'Used?', kind: 'pick-several', options: ['Svelte', 'Mapbox', 'Svelte', 'None of these'], followUps: { any: ' Where? ', mapbox: 'Which maps?', Nope: 'x' } });
    assert.deepEqual(several, { question: 'Used?', why: '', kind: 'pick-several', options: ['Svelte', 'Mapbox'], followUps: { Svelte: 'Where?', Mapbox: 'Which maps?' } });
    assert.deepEqual(readQuestion(several), several, 'the page reads it again');
    assert.deepEqual(readQuestion({ question: 'x', kind: 'yes-no', followUps: { no: 'Anything close?', Yes: 7 } }).followUps, { No: 'Anything close?' });
    assert.equal(readQuestion({ question: 'x', kind: 'short', followUps: { any: 'y' } }).followUps, undefined);
    assert.equal(readQuestion({ question: 'x', kind: 'pick-several', options: ['One', 'None'] }).kind, 'short');
});

test('readReview keeps up to 10 questions, and a merge of two reviews keeps all 20', () => {
    const qs = (p) => Array.from({ length: 12 }, (_, i) => ({ question: `${p}${i}?` }));
    const a = readReview(JSON.stringify({ questions: qs('a') })), b = readReview(JSON.stringify({ questions: qs('b') }));
    assert.equal(a.questions.length, 10);
    assert.equal(mergeReviews({}, [{ model: 'claude', ...a }, { model: 'codex', ...b }], 'T').questions.length, 20);
});

test('suggestedBlock lists earlier reviewers\' changes for the next one', () => {
    const r = readReview(JSON.stringify({ changes: [{ change: 'Add  Go', piece: 'resume', blocker: true }, { change: 'Cut the opener', piece: 'cover-letter' }] }));
    assert.equal(suggestedBlock([r]), '- [resume, blocker] Add Go\n- [cover-letter] Cut the opener');
    assert.equal(suggestedBlock([]), '');
});
